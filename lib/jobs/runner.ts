import "server-only";
import { limits } from "@/lib/config";
import { createServiceClient, type ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";
import { PermanentJobError, RetryLaterError, WaitForModelError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import { processMetaRevocations } from "@/lib/jobs/meta";
import { sweepAbandonedUploads, sweepOrphanedFiles } from "@/lib/jobs/sweep";

export type Job = Database["public"]["Tables"]["jobs"]["Row"];

export interface JobContext {
  db: ServiceClient;
  job: Job;
}

export interface RunSummary {
  done: number;
  retried: number;
  failed: number;
  waiting: number;
}

/** 1, 5, 15, 30 then 60 minutes. */
export function backoffSeconds(attempt: number): number {
  return [60, 300, 900, 1800][attempt - 1] ?? 3600;
}

const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 1000);

/** Records how a job ended. Exported for tests. */
export async function settle(db: ServiceClient, job: Job, error: unknown, summary: RunSummary) {
  const now = Date.now();

  // Asked for again while it ran (new copy to check, say): run it again rather
  // than record this run's failure.
  const requeued = await db.rpc("requeue_if_rerun", { job: job.id });
  if (requeued.data) {
    summary.retried++;
    return;
  }

  if (error instanceof RetryLaterError) {
    await db
      .from("jobs")
      .update({
        status: "queued",
        locked_at: null,
        attempts: Math.max(0, job.attempts - 1),
        run_at: new Date(now + error.retryAfterSeconds * 1000).toISOString(),
        last_error: message(error),
      })
      .eq("id", job.id);
    summary.retried++;
    return;
  }

  if (error instanceof WaitForModelError) {
    // Waiting for a model is not the job's fault, so the attempt is given back.
    await db
      .from("jobs")
      .update({
        status: "queued",
        locked_at: null,
        attempts: Math.max(0, job.attempts - 1),
        run_at: new Date(now + error.retryAfterSeconds * 1000).toISOString(),
        last_error: message(error),
      })
      .eq("id", job.id);
    await markSubject(db, job, "needs_model", error.message, "waitingForModel");
    summary.waiting++;
    return;
  }

  const permanent = error instanceof PermanentJobError || job.attempts >= job.max_attempts;
  if (permanent) {
    await db
      .from("jobs")
      .update({
        status: "failed",
        locked_at: null,
        last_error: message(error),
        finished_at: new Date(now).toISOString(),
      })
      .eq("id", job.id);
    if (error instanceof PermanentJobError) {
      await markSubject(db, job, "failed", error.userMessage, error.code, error.params);
    } else {
      await markSubject(db, job, "failed", "Processing failed. Try again later.", "failed");
    }
    summary.failed++;
    return;
  }

  await db
    .from("jobs")
    .update({
      status: "queued",
      locked_at: null,
      run_at: new Date(now + backoffSeconds(job.attempts) * 1000).toISOString(),
      last_error: message(error),
    })
    .eq("id", job.id);
  summary.retried++;
}

/**
 * Records why a job stopped on what it works on.
 * - A source shows it.
 * - A campaign step (drafting, transcreating) shows it on the campaign while
 *   the campaign is still being generated.
 * - A post step shows it on the post: waiting for AI keeps the post busy with
 *   a note; failing frees it with a reason. A failed rewrite still has its
 *   post checked, so the campaign can finish; a failed check fails a campaign
 *   still being generated. A finished campaign is never changed.
 */
async function markSubject(
  db: ServiceClient,
  job: Job,
  status: "failed" | "needs_model",
  error: string,
  code: string,
  params: Record<string, string | number> = {},
) {
  const payload = job.payload as { source_id?: unknown; campaign_id?: unknown; post_id?: unknown };
  if (typeof payload.source_id === "string") {
    await db
      .from("sources")
      .update({ status, error, error_code: code, error_params: params })
      .eq("id", payload.source_id)
      .eq("workspace_id", job.workspace_id);
  }
  const campaign = typeof payload.campaign_id === "string" ? payload.campaign_id : null;
  if (typeof payload.post_id === "string") {
    const post = payload.post_id;
    if (status === "needs_model") {
      await db.from("post_variants").update({ waiting_for_model: true }).eq("id", post).eq("workspace_id", job.workspace_id);
      return;
    }
    await db
      .from("post_variants")
      .update({ busy: false, waiting_for_model: false, error_code: code })
      .eq("id", post)
      .eq("workspace_id", job.workspace_id);
    if (job.type === "rewrite_post" && campaign) {
      await db.rpc("enqueue_job", {
        ws: job.workspace_id,
        job: "check_post",
        job_payload: { post_id: post, campaign_id: campaign },
        key: `check_post:${post}`,
      });
      return;
    }
    if (job.type !== "check_post") return;
  }
  if (campaign) {
    await db
      .from("campaigns")
      .update({ status, error_code: code, error_params: params })
      .eq("id", campaign)
      .eq("workspace_id", job.workspace_id)
      .in("status", ["generating", "needs_model"]);
  }
}

/**
 * Claims and runs due jobs until none are left or the time budget is spent.
 * Each handler is meant to finish well under a minute and to be safe to run
 * twice, because a job whose runner died is claimed again after 10 minutes.
 */
export async function runDueJobs(
  budgetMs: number = limits.jobs.tickBudgetMs,
  db: ServiceClient = createServiceClient(),
): Promise<RunSummary> {
  const summary: RunSummary = { done: 0, retried: 0, failed: 0, waiting: 0 };
  const deadline = Date.now() + budgetMs;

  // Each step on its own, so one that keeps failing (storage down, say) never holds up the others.
  const housekeeping: [string, () => Promise<unknown>][] = [
    // A post whose publish job stopped for good is failed with a reason, never left waiting.
    [
      "stuck posts",
      async () => {
        const stuck = await db.rpc("give_up_stuck_publishes");
        if (stuck.error) throw new Error(stuck.error.message);
      },
    ],
    ["abandoned uploads", () => sweepAbandonedUploads(db)],
    ["orphaned files", () => sweepOrphanedFiles(db)],
    ["Meta requests", () => processMetaRevocations(db)],
  ];
  for (const [name, step] of housekeeping) {
    try {
      await step();
    } catch (error) {
      console.error(`Housekeeping (${name}) failed:`, message(error));
    }
  }

  while (Date.now() < deadline) {
    const { data: jobs, error } = await db.rpc("claim_jobs", { batch: limits.jobs.batch });
    if (error) throw new Error(`Could not claim jobs: ${error.message}`);
    if (!jobs.length) break;

    for (const job of jobs) {
      try {
        await handlers[job.type]({ db, job });
        // Done, or queued again at once if it was asked for while it ran.
        const finished = await db.rpc("finish_job", { job: job.id });
        if (finished.error) throw new Error(`Could not finish the job: ${finished.error.message}`);
        summary.done++;
      } catch (error) {
        if (error instanceof PermanentJobError) {
          // Refusing bad input (wrong type, duplicate, blocked address) is normal.
          console.warn(`Job ${job.type} ${job.id} stopped: ${message(error)}`);
        } else if (error instanceof RetryLaterError) {
          console.warn(`Job ${job.type} ${job.id} runs again in ${error.retryAfterSeconds}s: ${message(error)}`);
        } else if (error instanceof WaitForModelError) {
          console.warn(`Job ${job.type} ${job.id} waiting: ${message(error)}`);
        } else {
          console.error(`Job ${job.type} ${job.id} failed:`, message(error));
        }
        await settle(db, job, error, summary);
      }
    }
  }
  return summary;
}
