"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { CHANNELS } from "@/lib/campaigns/model";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { workspaceIdSchema } from "@/lib/validation";

/**
 * Taking access away: suspending, reinstating, ending a member's sessions and
 * removing them. The database refuses (and logs) anyone but an owner; what a
 * member leaves behind is wound down as the owner chooses.
 */

export type MemberActionResult =
  | { ok: true; cancelled: number; cancelledOnAccounts: number; disconnected: number; busyAccounts: string[]; invitationsWithdrawn: number }
  | { ok: false; error: "notAllowed" | "lastOwner" | "ownMembership" | "invalid" | "unexpected" };

export interface Footprint {
  scheduled: { id: string; channel: (typeof CHANNELS)[number]; language: string; scheduledAt: string; campaign: string }[];
  /** With how many posts are waiting on each, whoever scheduled them: disconnecting cancels them. */
  accounts: { id: string; provider: string; name: string | null; waiting: number }[];
  /** Their pending invitations, which are always withdrawn. */
  invitations: number;
}

const target = z.object({ workspace: workspaceIdSchema, member: z.uuid() });
const windDown = { scheduled: z.enum(["keep", "cancel"]), accounts: z.enum(["keep", "disconnect"]) };

function outcome(data: unknown, error: { code?: string; message?: string } | null): MemberActionResult {
  if (error) {
    if (error.message === "own_membership") return { ok: false, error: "ownMembership" };
    if (error.message === "invalid_input") return { ok: false, error: "invalid" };
    const failure = databaseFailure(error);
    return { ok: false, error: failure === "lastOwner" || failure === "notAllowed" ? failure : "unexpected" };
  }
  const result = data as {
    ok?: boolean;
    denied?: string;
    cancelled?: number;
    cancelled_on_accounts?: number;
    disconnected?: number;
    busy_accounts?: unknown;
    invitations_withdrawn?: number;
  } | null;
  if (!result?.ok) return { ok: false, error: result?.denied ? "notAllowed" : "unexpected" };
  return {
    ok: true,
    cancelled: result.cancelled ?? 0,
    cancelledOnAccounts: result.cancelled_on_accounts ?? 0,
    disconnected: result.disconnected ?? 0,
    invitationsWithdrawn: result.invitations_withdrawn ?? 0,
    busyAccounts: Array.isArray(result.busy_accounts) ? result.busy_accounts.filter((name): name is string => typeof name === "string") : [],
  };
}

async function run(workspace: string, call: (supabase: Awaited<ReturnType<typeof createClient>>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>) {
  await requireUser(`/${workspace}/settings/members`);
  const supabase = await createClient();
  const { data, error } = await call(supabase);
  const result = outcome(data, error);
  if (result.ok) revalidatePath(`/${workspace}`, "layout");
  return result;
}

/** What a member would leave behind, for the suspend and remove dialogs. */
export async function memberFootprint(input: unknown): Promise<Footprint | { error: "invalid" | "notAllowed" }> {
  const parsed = target.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/settings/members`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("member_footprint", { member: parsed.data.member });
  if (error || !data) return { error: "notAllowed" };
  const value = data as { scheduled?: unknown[]; accounts?: unknown[]; invitations?: unknown };
  const scheduled = z
    .array(z.object({ id: z.uuid(), channel: z.enum(CHANNELS), language: z.string(), scheduled_at: z.string(), campaign: z.string() }))
    .catch([])
    .parse(value.scheduled ?? []);
  const accounts = z
    .array(z.object({ id: z.uuid(), provider: z.string(), name: z.string().nullable(), waiting: z.number().int().min(0).catch(0) }))
    .catch([])
    .parse(value.accounts ?? []);
  return {
    scheduled: scheduled.map((row) => ({ id: row.id, channel: row.channel, language: row.language, scheduledAt: row.scheduled_at, campaign: row.campaign })),
    accounts,
    invitations: typeof value.invitations === "number" ? value.invitations : 0,
  };
}

export async function suspendMember(input: unknown): Promise<MemberActionResult> {
  const parsed = target.extend({ reason: z.string().trim().max(500), ...windDown }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { workspace, member, reason, scheduled, accounts } = parsed.data;
  return run(workspace, (supabase) => supabase.rpc("suspend_member", { member, reason, scheduled, accounts }));
}

export async function reinstateMember(input: unknown): Promise<MemberActionResult> {
  const parsed = target.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(parsed.data.workspace, (supabase) => supabase.rpc("reinstate_member", { member: parsed.data.member }));
}

export async function endMemberSessions(input: unknown): Promise<MemberActionResult> {
  const parsed = target.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(parsed.data.workspace, (supabase) => supabase.rpc("end_member_sessions", { member: parsed.data.member }));
}

export async function removeMember(input: unknown): Promise<MemberActionResult> {
  const parsed = target.extend(windDown).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { workspace, member, scheduled, accounts } = parsed.data;
  return run(workspace, (supabase) => supabase.rpc("remove_member", { member, scheduled, accounts }));
}
