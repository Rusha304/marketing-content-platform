import "server-only";
import { createClient } from "@/lib/db/server";
import { ruleMatchSchema, type ApprovalRule } from "@/lib/approvals/model";

export async function listApprovalRules(workspace: string): Promise<ApprovalRule[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("approval_rules")
    .select("id, name, enabled, match, approver_roles")
    .eq("workspace_id", workspace)
    .order("created_at");
  if (error) throw new Error(`Could not load approval rules: ${error.message}`);
  const counts = await Promise.all(data.map((rule) => supabase.rpc("approval_rule_matches", { ws: workspace, conditions: rule.match })));
  return data.map((rule, index) => ({
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    match: ruleMatchSchema.catch({}).parse(rule.match),
    ownersOnly: !rule.approver_roles.includes("reviewer"),
    matching: counts[index]?.data ?? 0,
  }));
}
