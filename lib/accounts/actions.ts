"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldError, type FieldProblem } from "@/lib/forms/text";
import { mockAccount, saveConnected } from "@/lib/accounts/save";
import { requireUser } from "@/lib/auth/session";
import { connectBluesky } from "@/lib/channels/adapters/bluesky";
import { ConnectError } from "@/lib/channels/connect";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { hasEncryptionKey } from "@/lib/security/crypto";
import { publicFetch } from "@/lib/security/ssrf";
import { workspaceIdSchema } from "@/lib/validation";

export interface AccountActionResult {
  ok?: boolean;
  error?: "invalid" | "invalidCredentials" | "notAllowed" | "notConfigured" | "network" | "busy" | "unexpected";
  /** With "invalid", when one field is to blame: which, and why. */
  field?: string;
  problem?: FieldProblem;
  max?: number;
  length?: number;
}

const blueskyInput = z.object({
  workspace: workspaceIdSchema,
  identifier: z.string().trim().min(3).max(253),
  appPassword: z.string().trim().min(4).max(100),
});

/** Connects a Bluesky account with its handle and an app password (never the account's own password). */
export async function connectBlueskyAccount(input: unknown): Promise<AccountActionResult> {
  const parsed = blueskyInput.safeParse(input);
  if (!parsed.success) {
    const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
    return { error: "invalid", ...fieldError(parsed.error, raw, { identifier: { max: 253, required: true }, appPassword: { max: 100, required: true } }) };
  }
  const { workspace, identifier, appPassword } = parsed.data;
  const user = await requireUser(`/${workspace}/settings/accounts`);
  if (!hasEncryptionKey()) return { error: "notConfigured" };
  const supabase = await createClient();
  // Owners only, checked before anything leaves the server.
  const member = await supabase.from("workspace_members").select("role").eq("workspace_id", workspace).eq("user_id", user.id).maybeSingle();
  if (member.data?.role !== "owner") return { error: "notAllowed" };
  try {
    const account = env().CHANNELS_MOCK
      ? mockAccount("bluesky", identifier.replace(/^@/, ""))
      : await connectBluesky({ identifier: identifier.replace(/^@/, ""), appPassword, fetch: publicFetch });
    await saveConnected(supabase, workspace, "bluesky", [account]);
  } catch (error) {
    if (error instanceof ConnectError) return { error: error.code === "invalid_credentials" ? "invalidCredentials" : error.code === "network" ? "network" : "unexpected" };
    const failure = databaseFailure(error as { code?: string; message?: string });
    return { error: failure === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  revalidatePath(`/${workspace}/settings/accounts`);
  return { ok: true };
}

/** Disconnects an account: its tokens are deleted and what was queued for it is cancelled. */
export async function disconnectAccount(input: unknown): Promise<AccountActionResult> {
  const parsed = z.object({ workspace: workspaceIdSchema, account: z.uuid() }).safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/settings/accounts`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("disconnect_social_account", { account: parsed.data.account });
  // A post is going out on it right now; a moment later it can be disconnected.
  if (error?.message === "account_busy") return { error: "busy" };
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  revalidatePath(`/${parsed.data.workspace}/settings/accounts`);
  revalidatePath(`/${parsed.data.workspace}/calendar`);
  return { ok: true };
}
