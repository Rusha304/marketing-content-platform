import "server-only";
import { limits } from "@/lib/config";
import { createServiceClient, type ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";
import { PermanentJobError, WaitForModelError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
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
    await markSource(db, job, "needs_model", error.message, "waitingForModel");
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
      await markSource(db, job, "failed", error.userMessage, error.code, error.params);
    } else {
      await markSource(db, job, "failed", "Processing failed. Try again later.", "failed");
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

async function markSource(
  db: ServiceClient,
  job: Job,
  status: "failed" | "needs_model",
  error: string,
  code: string,
  params: Record<string, string | number> = {},
) {
  const sourceId = (job.payload as { source_id?: unknown }).source_id;
  if (typeof sourceId !== "string") return;
  await db
    .from("sources")
    .update({ status, error, error_code: code, error_params: params })
    .eq("id", sourceId)
    .eq("workspace_id", job.workspace_id);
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

  try {
    await sweepAbandonedUploads(db);
    await sweepOrphanedFiles(db);
  } catch (error) {
    console.error("Housekeeping failed:", message(error));
  }

  while (Date.now() < deadline) {
    const { data: jobs, error } = await db.rpc("claim_jobs", { batch: limits.jobs.batch });
    if (error) throw new Error(`Could not claim jobs: ${error.message}`);
    if (!jobs.length) break;

    for (const job of jobs) {
      try {
        await handlers[job.type]({ db, job });
        await db
          .from("jobs")
          .update({ status: "done", locked_at: null, finished_at: new Date().toISOString(), last_error: null })
          .eq("id", job.id);
        summary.done++;
      } catch (error) {
        if (error instanceof PermanentJobError) {
          // Refusing bad input (wrong type, duplicate, blocked address) is normal.
          console.warn(`Job ${job.type} ${job.id} stopped: ${message(error)}`);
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
