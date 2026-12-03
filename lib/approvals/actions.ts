"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ruleMatchSchema } from "@/lib/approvals/model";
import { requireUser } from "@/lib/auth/session";
import { canonicalLanguage } from "@/lib/campaigns/model";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { workspaceIdSchema } from "@/lib/validation";

export type RuleActionResult = { ok: true } | { ok: false; error: "notAllowed" | "invalid" | "language" | "gone" | "unexpected" };

const saveInput = z.object({
  workspace: workspaceIdSchema,
  rule: z.uuid().nullable(),
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  // Languages are checked and written the way campaigns store them ("pt-BR"), below.
  match: ruleMatchSchema.extend({ languages: z.array(z.string().max(35)).min(1).max(20).optional() }),
  ownersOnly: z.boolean(),
});

/** A refusal (not an owner) comes back from the database as a logged result; a rule deleted meanwhile as "gone". */
function fromResult(data: unknown, error: { code?: string; message?: string } | null): RuleActionResult {
  if (error) return { ok: false, error: error.message === "invalid_rule" ? "invalid" : databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  const result = data as { ok?: boolean; gone?: boolean; denied?: string } | null;
  if (result?.ok) return { ok: true };
  if (result?.gone) return { ok: false, error: "gone" };
  return { ok: false, error: result?.denied ? "notAllowed" : "unexpected" };
}

export async function saveApprovalRule(input: unknown): Promise<RuleActionResult> {
  const parsed = saveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { workspace, rule, name, enabled, match, ownersOnly } = parsed.data;
  let languages: string[] | undefined;
  if (match.languages) {
    const canonical = match.languages.map(canonicalLanguage);
    if (canonical.some((tag) => tag === null)) return { ok: false, error: "language" };
    languages = [...new Set(canonical as string[])];
  }
  await requireUser(`/${workspace}/settings/approvals`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_approval_rule", {
    ws: workspace,
    rule: rule as string,
    rule_name: name,
    rule_enabled: enabled,
    conditions: { ...match, ...(languages ? { languages } : {}) },
    roles: ownersOnly ? ["owner"] : ["owner", "reviewer"],
  });
  const result = fromResult(data, error);
  // A rule deleted meanwhile leaves the list too.
  if (result.ok || result.error === "gone") revalidatePath(`/${workspace}`, "layout");
  return result;
}

export async function deleteApprovalRule(input: unknown): Promise<RuleActionResult> {
  const parsed = z.object({ workspace: workspaceIdSchema, rule: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/settings/approvals`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_approval_rule", { ws: parsed.data.workspace, rule: parsed.data.rule });
  const result = fromResult(data, error);
  if (result.ok || result.error === "gone") revalidatePath(`/${parsed.data.workspace}`, "layout");
  return result;
}
