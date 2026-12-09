import "server-only";
import { limits } from "@/lib/config";
import { createServiceClient, type ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";
import { PermanentJobError, RetryLaterError, WaitForModelError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import { processMetaRevocations } from "@/lib/jobs/meta";
import { abandonAdjustment, afterWriting, reviewUndrawnPosts, settleWrittenPosts } from "@/lib/jobs/handlers/pipeline";
import { sweepAbandonedUploads, sweepOrphanedFiles, sweepStalePreviews, sweepUnusedBackgrounds } from "@/lib/jobs/sweep";

export type Job = Database["public"]["Tables"]["jobs"]["Row"];

export interface JobContext {
  db: ServiceClient;
  job: Job;
  /**
   * When the job's work should be over (ms since the epoch), so the tick ends
   * inside the platform's 300 s. Steps that are only nice to have are skipped
   * past it; tests that call a handler directly leave it out.
   */
  deadline?: number;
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

/** The pipeline's own steps per post: one that gives up shows its post rather than hiding it. */
const PIPELINE_STEPS: readonly Job["type"][] = ["design_post", "review_post", "polish_post"];

/**
 * Records why a job stopped on what it works on.
 * - A source shows it.
 * - A campaign step (drafting, transcreating) shows it on the campaign while
 *   the campaign is still being generated.
 * - A post step shows it on the post: waiting for AI keeps the post busy with
 *   a note (and, while the campaign is being generated, shows the campaign as
 *   waiting, so its alert and Retry appear: the post itself is still hidden);
 *   failing frees it with a reason. A failed rewrite still has its post
 *   checked, so the campaign can finish; a failed check fails a campaign
 *   still being generated. A finished campaign is never changed.
 * - Backgrounds are decoration no post waits for: they never change the campaign.
 */
async function markSubject(
  db: ServiceClient,
  job: Job,
  status: "failed" | "needs_model",
  error: string,
  code: string,
  params: Record<string, string | number> = {},
) {
  // Neither holds a post back: backgrounds are decoration, and a post the server could not draw waits for the page.
  if (job.type === "generate_backgrounds" || job.type === "draw_post") return;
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
      if (campaign) {
        await db
          .from("campaigns")
          .update({ status, error_code: code, error_params: params })
          .eq("id", campaign)
          .eq("workspace_id", job.workspace_id)
          .eq("status", "generating");
      }
      return;
    }
    await db
      .from("post_variants")
      .update({ busy: false, waiting_for_model: false, error_code: code })
      .eq("id", post)
      .eq("workspace_id", job.workspace_id);
    // A pipeline step that gave up shows the post as it is, for a person to
    // look at, rather than hiding it for good; checking it again lets the
    // campaign finish.
    if (PIPELINE_STEPS.includes(job.type) && campaign) {
      await db
        .from("post_variants")
        .update({ review_state: "attention", revealed_at: new Date().toISOString() })
        .eq("id", post)
        .eq("workspace_id", job.workspace_id)
        .not("review_state", "in", "(passed,attention)");
      await db.rpc("enqueue_job", {
        ws: job.workspace_id,
        job: "check_post",
        job_payload: { post_id: post, campaign_id: campaign },
        key: `check_post:${post}`,
      });
      return;
    }
    // The sentence check only advises: one that gave up lets its post go on,
    // to the designer or to wait for a person, without it.
    if (job.type === "check_copy" && campaign) {
      await db
        .from("post_variants")
        .update({ statements_checked_at: new Date().toISOString() })
        .eq("id", post)
        .eq("workspace_id", job.workspace_id)
        .eq("review_state", "written")
        .is("statements_checked_at", null);
      await afterWriting(db, campaign, post);
      return;
    }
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
  // A person's adjustment of a finished campaign that gave up never fails the
  // campaign (Retry would write it anew): its posts go back as they were.
  if (job.type === "adjust_campaign_look" && campaign && status === "failed") {
    await abandonAdjustment(db, campaign);
    return;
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
 * The platform stops a tick's function at 300 s. A tick claims new work for
 * limits.jobs.tickBudgetMs (120 s), so the longest single step (a writing
 * task, 160 s) still ends in time; this is when every job's work should be over.
 */
const HARD_STOP_MS = 285_000;
/** The longest a tick waits for work due in a moment (a review waiting for its check, say). */
const SHORT_WAIT_MS = 3_000;
/** How often a tick with jobs in flight looks for newly due work. */
const POLL_MS = 3_000;
/** Housekeeping runs once a minute at most, however often ticks start. */
const HOUSEKEEPING_EVERY_MS = 50_000;
/**
 * A tick hands its work to one already claiming only while that one has this
 * long left to claim; one about to stop could leave the work for a minute.
 */
const HAND_OVER_MS = 30_000;

/** One tick's loop, as other ticks in the same process see it. */
interface Tick {
  /** When it stops claiming new jobs. */
  claimUntil: number;
  /** Something may be due: a job ended, or another tick asked for a round. */
  signalled: boolean;
  /** Ends its current wait early. */
  wake: (() => void) | null;
}

/**
 * Kept on globalThis so a development reload of this module does not start a
 * second, unguarded loop beside the first.
 */
const runner: { tick: Tick | null; housekeptAt: number } = ((globalThis as { __jobRunner?: { tick: Tick | null; housekeptAt: number } }).__jobRunner ??= {
  tick: null,
  housekeptAt: 0,
});

function signal(tick: Tick) {
  tick.signalled = true;
  tick.wake?.();
}

/** Waits up to `ms`, or until the tick is signalled. */
function nap(tick: Tick, ms: number): Promise<void> {
  if (tick.signalled) {
    tick.signalled = false;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      if (tick.wake === done) tick.wake = null;
      resolve();
    };
    const timer = setTimeout(done, ms);
    tick.wake = done;
  });
}

/** When the next queued job is due, if within `withinMs`; null when none is. */
async function nextDueWithin(db: ServiceClient, withinMs: number): Promise<number | null> {
  const { data, error } = await db
    .from("jobs")
    .select("run_at")
    .eq("status", "queued")
    .lte("run_at", new Date(Date.now() + withinMs).toISOString())
    .order("run_at")
    .limit(1);
  if (error || !data?.length) return null;
  return new Date(data[0]!.run_at).getTime();
}

async function housekeeping(db: ServiceClient) {
  // Each step on its own, so one that keeps failing (storage down, say) never holds up the others.
  const steps: [string, () => Promise<unknown>][] = [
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
    ["old previews", () => sweepStalePreviews(db)],
    ["undrawn posts", () => reviewUndrawnPosts(db)],
    ["written posts", () => settleWrittenPosts(db)],
    ["unused backgrounds", () => sweepUnusedBackgrounds(db)],
    ["Meta requests", () => processMetaRevocations(db)],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      console.error(`Housekeeping (${name}) failed:`, message(error));
    }
  }
}

/**
 * Claims and runs due jobs until none are left or the time budget is spent.
 * Each handler is meant to finish well under a minute and to be safe to run
 * twice, because a job whose runner died is claimed again after 10 minutes.
 *
 * Up to limits.jobs.batch jobs run side by side, and a free slot is filled as
 * soon as a job ends, so one post's slow AI call never holds up the others.
 * Only one tick claims at a time in a process: a tick that starts while
 * another is claiming (the scheduler's, or one started after a server
 * action) asks that one to look again and returns at once, rather than
 * polling and waiting beside it.
 */
export async function runDueJobs(
  budgetMs: number = limits.jobs.tickBudgetMs,
  db: ServiceClient = createServiceClient(),
): Promise<RunSummary> {
  const summary: RunSummary = { done: 0, retried: 0, failed: 0, waiting: 0 };
  const started = Date.now();
  const current = runner.tick;
  if (current && started < current.claimUntil - HAND_OVER_MS) {
    signal(current);
    return summary;
  }
  const tick: Tick = { claimUntil: started + budgetMs, signalled: false, wake: null };
  runner.tick = tick;
  try {
    if (started - runner.housekeptAt >= HOUSEKEEPING_EVERY_MS) {
      runner.housekeptAt = started;
      await housekeeping(db);
    }
    await work(db, tick, started + Math.max(HARD_STOP_MS, budgetMs), summary);
  } finally {
    if (runner.tick === tick) runner.tick = null;
  }
  return summary;
}

async function work(db: ServiceClient, tick: Tick, deadline: number, summary: RunSummary) {
  const running = new Set<Promise<void>>();
  // Whether jobs ran since the last short wait: only a tick that just ran
  // jobs waits for the next one, so an idle tick ends at once.
  let worked = false;
  for (;;) {
    const claiming = Date.now() < tick.claimUntil;
    const room = limits.jobs.batch - running.size;
    if (claiming && room > 0) {
      // A signal from here on means something new: it is kept for the next look.
      tick.signalled = false;
      const { data: jobs, error } = await db.rpc("claim_jobs", { batch: room });
      if (error && running.size === 0) throw new Error(`Could not claim jobs: ${error.message}`);
      if (error) console.error("Could not claim jobs:", error.message);
      if (jobs?.length) {
        worked = true;
        for (const job of jobs) {
          const run: Promise<void> = runOne(db, job, deadline, summary).finally(() => {
            running.delete(run);
            signal(tick);
          });
          running.add(run);
        }
        continue;
      }
    }
    if (running.size > 0) {
      if (!claiming) {
        // Past the claim cutoff: only the jobs already started are finished.
        await Promise.allSettled([...running]);
        break;
      }
      // Until a job ends, another tick asks for a round, or work may have come due.
      await nap(tick, POLL_MS);
      continue;
    }
    if (!claiming) break;
    if (tick.signalled) continue;
    if (!worked) break;
    // A step that waits a few seconds (a review waiting for its check, say)
    // is waited for, once per round of work, so a campaign does not stall
    // until the next tick; anything later is left to the next tick.
    worked = false;
    const soon = await nextDueWithin(db, SHORT_WAIT_MS);
    if (tick.signalled) continue;
    if (soon === null || soon >= tick.claimUntil) break;
    await nap(tick, Math.max(250, soon - Date.now()));
  }
}

async function runOne(db: ServiceClient, job: Job, deadline: number, summary: RunSummary) {
  try {
    await handlers[job.type]({ db, job, deadline });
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
    try {
      await settle(db, job, error, summary);
    } catch (failure) {
      // The job stays running and is claimed again after 10 minutes.
      console.error(`Could not record how job ${job.id} ended:`, message(failure));
    }
  }
}
