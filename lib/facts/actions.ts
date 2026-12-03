"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

export interface FactsActionState {
  ok?: boolean;
  /** How many facts were confirmed. */
  count?: number;
  /** "keep" when both values were kept, else the chosen fact. */
  chosen?: string;
  error?: "invalid" | "notAllowed" | "closed" | "unexpected";
}

function failure(error: { code?: string; message?: string }): FactsActionState {
  if (error.message === "conflict_closed") return { error: "closed" };
  if (error.message === "invalid_value" || error.code === "22023") return { error: "invalid" };
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

function refresh(workspace: string) {
  // A decision queues work: the conflicts are worked out again, and posts waiting for a fact are checked again.
  kickJobRunner();
  revalidatePath(`/${workspace}/facts`);
  revalidatePath(`/${workspace}/library`, "layout");
}

const bulk = z.object({ workspace: workspaceIdSchema, facts: z.array(z.uuid()).min(1).max(50) });

/**
 * Confirms the selected facts that both checks agreed on. Facts the checks
 * did not agree on are confirmed one by one, after a person has looked at
 * what each check found.
 */
export async function confirmAgreedFacts(_previous: FactsActionState, formData: FormData): Promise<FactsActionState> {
  const parsed = bulk.safeParse({ workspace: formData.get("workspace"), facts: formData.getAll("fact") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/facts`);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("facts")
    .update({ status: "confirmed" })
    .eq("workspace_id", parsed.data.workspace)
    .in("id", parsed.data.facts)
    .eq("status", "extracted")
    .eq("check_status", "agreed")
    .select("id");
  if (error) return failure(error);
  if (data.length === 0) {
    // Nothing a person may change here: a reviewer, or facts already decided.
    const readable = await supabase.from("facts").select("id", { count: "exact", head: true }).in("id", parsed.data.facts).eq("status", "extracted");
    return (readable.count ?? 0) > 0 ? { error: "notAllowed" } : { ok: true, count: 0 };
  }
  refresh(parsed.data.workspace);
  return { ok: true, count: data.length };
}

const choice = z.object({
  workspace: workspaceIdSchema,
  conflict: z.uuid(),
  fact: z.union([z.uuid(), z.literal("keep")]),
});

/** "Use this value" confirms one fact and rejects the others; "Keep both" closes the conflict and changes nothing else. */
export async function chooseFactValue(_previous: FactsActionState, formData: FormData): Promise<FactsActionState> {
  const parsed = choice.safeParse({ workspace: formData.get("workspace"), conflict: formData.get("conflict"), fact: formData.get("fact") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/facts`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_fact_conflict", {
    conflict: parsed.data.conflict,
    ...(parsed.data.fact === "keep" ? {} : { fact: parsed.data.fact }),
  });
  if (error) return failure(error);
  refresh(parsed.data.workspace);
  return { ok: true, chosen: parsed.data.fact };
}
