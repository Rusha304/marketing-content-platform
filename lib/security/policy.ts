"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

/**
 * A workspace's sign-in policy: whether Google or Microsoft sign-in is
 * required, from which domains or Microsoft tenants, and how often everyone
 * signs in again. The database refuses (and logs) anyone but an owner, and
 * any policy the saving owner's own session would fail.
 */

const policySchema = z.object({
  workspace: workspaceIdSchema,
  ssoRequired: z.boolean(),
  providers: z.array(z.enum(["google", "azure"])).min(1).max(2),
  domains: z.array(z.string().trim().toLowerCase().max(253)).max(20),
  tenants: z.array(z.string().trim().toLowerCase().max(64)).max(20),
  reauthHours: z.union([z.null(), z.number().int().min(1).max(720)]),
});

export type PolicyInput = z.input<typeof policySchema>;
export type Refusal = "idp_revoked" | "reauth_required" | "sso_required" | "provider_not_allowed" | "domain_not_allowed" | "tenant_not_allowed" | "not_signed_in";

export type SaveResult = { ok: true } | { ok: false; error: "notAllowed" | "invalid" | "unexpected" } | { ok: false; error: "locksYouOut"; reason: Refusal };

const rpcArgs = (input: z.output<typeof policySchema>) => ({
  ws: input.workspace,
  sso: input.ssoRequired,
  providers: input.providers,
  domains: input.domains.filter(Boolean),
  tenants: input.tenants.filter(Boolean),
  reauth: input.reauthHours as number,
});

/** Who the policy would shut out now, for the form's preview. */
export async function previewSignInPolicy(input: unknown): Promise<{ email: string; reason: Refusal }[] | { error: "invalid" | "notAllowed" }> {
  const parsed = policySchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/security`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("preview_workspace_security", rpcArgs(parsed.data));
  if (error) return { error: error.message === "invalid_policy" ? "invalid" : "notAllowed" };
  return (data ?? []).map((row) => ({ email: row.email, reason: row.reason as Refusal }));
}

export async function saveSignInPolicy(input: unknown): Promise<SaveResult> {
  const parsed = policySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/security`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_workspace_security", rpcArgs(parsed.data));
  if (error) return { ok: false, error: error.message === "invalid_policy" ? "invalid" : databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  const result = data as { ok?: boolean; denied?: string; locks_you_out?: Refusal } | null;
  if (result?.locks_you_out) return { ok: false, error: "locksYouOut", reason: result.locks_you_out };
  if (!result?.ok) return { ok: false, error: result?.denied ? "notAllowed" : "unexpected" };
  revalidatePath(`/${parsed.data.workspace}`, "layout");
  return { ok: true };
}

/** Asks Google, Microsoft or the demo provider now whether each member's sign-in still stands. */
export async function checkSignInsNow(input: unknown): Promise<{ ok: true; queued: number } | { ok: false; error: "notAllowed" | "rateLimited" | "invalid" | "unexpected" }> {
  const parsed = z.object({ workspace: workspaceIdSchema }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/security`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_idp_check", { ws: parsed.data.workspace });
  if (error) return { ok: false, error: error.message === "rate_limited" ? "rateLimited" : "unexpected" };
  const result = data as { ok?: boolean; queued?: number } | null;
  if (!result?.ok) return { ok: false, error: "notAllowed" };
  kickJobRunner();
  return { ok: true, queued: result.queued ?? 0 };
}
