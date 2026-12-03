import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiTask } from "@/lib/ai/router";
import type { Database } from "@/lib/db/types";

/** Drafts, transcreations and rewrites: what "generations left today" counts. */
export const GENERATION_TASKS: AiTask[] = ["draft_campaign", "transcreate", "rewrite_post"];

/** Successful model calls of these tasks by the workspace since midnight UTC (cached answers are not calls). */
export async function generationsToday(
  db: SupabaseClient<Database>,
  workspaceId: string,
  tasks: AiTask[] = GENERATION_TASKS,
): Promise<number> {
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const { count, error } = await db
    .from("ai_calls")
    .select("task", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .in("task", tasks)
    .eq("status", "ok")
    .neq("model", "mock")
    .gte("created_at", midnight.toISOString());
  if (error) throw new Error(`Could not count AI calls: ${error.message}`);
  return count ?? 0;
}

/**
 * Model calls a workspace may make per day for tasks that have a rule-based
 * twin (the classifier, insight phrasing). Beyond it the twin answers, so the
 * allowance never blocks anything.
 */
export const DAILY_TASK_ALLOWANCE = {
  classify_content: 300,
  phrase_insights: 60,
} as const satisfies Partial<Record<AiTask, number>>;

/** Whether the workspace may still call a model for `task` today. */
export async function withinAllowance(
  db: SupabaseClient<Database>,
  workspaceId: string,
  task: keyof typeof DAILY_TASK_ALLOWANCE,
): Promise<boolean> {
  return (await generationsToday(db, workspaceId, [task])) < DAILY_TASK_ALLOWANCE[task];
}
