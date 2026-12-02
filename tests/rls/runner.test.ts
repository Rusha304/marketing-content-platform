import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PermanentJobError, WaitForModelError } from "@/lib/jobs/errors";
import { loadSource } from "@/lib/jobs/handlers/shared";
import { backoffSeconds, settle, type Job, type RunSummary } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { inRolledBackTransaction } from "./database";

const db = serviceClient();
let ws: string;
let owner: TestUser;

beforeAll(async () => {
  owner = await createUser("runner");
  ws = await createWorkspace(owner, "Runner");
});

afterAll(deleteCreatedUsers);

/**
 * A source and a job that a runner is holding. The job is locked, so no other
 * runner on this database claims it during the test.
 */
async function running(attempts = 1) {
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, status: "processing" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const job = await db
    .from("jobs")
    .insert({
      workspace_id: ws,
      type: "ingest_extract",
      payload: { source_id: source.data.id },
      status: "running",
      locked_at: new Date().toISOString(),
      attempts,
    })
    .select("*")
    .single();
  if (job.error) throw job.error;
  return { sourceId: source.data.id, job: job.data as Job };
}

const summary = (): RunSummary => ({ done: 0, retried: 0, failed: 0, waiting: 0 });

async function state(sourceId: string, jobId: string) {
  const [source, job] = await Promise.all([
    db.from("sources").select("status, error_code, error_params").eq("id", sourceId).single(),
    db.from("jobs").select("status, attempts, run_at, locked_at").eq("id", jobId).single(),
  ]);
  return { source: source.data!, job: job.data! };
}

const secondsFromNow = (iso: string) => (new Date(iso).getTime() - Date.now()) / 1000;

describe("settling a job", () => {
  it("waits for a model without using up an attempt", async () => {
    const { sourceId, job } = await running(2);
    const counts = summary();
    await settle(db, job, new WaitForModelError("No model", 900), counts);

    const after = await state(sourceId, job.id);
    expect(after.source).toEqual({ status: "needs_model", error_code: "waitingForModel", error_params: {} });
    expect(after.job).toMatchObject({ status: "queued", attempts: 1, locked_at: null });
    expect(secondsFromNow(after.job.run_at)).toBeGreaterThan(890);
    expect(counts.waiting).toBe(1);

    // Once the job runs again, the source shows as processing.
    const loaded = await loadSource(db, ws, sourceId);
    expect(loaded?.status).toBe("processing");
    expect((await state(sourceId, job.id)).source.status).toBe("processing");
  });

  it("retries an unexpected error later, leaving the source as it was", async () => {
    const { sourceId, job } = await running(2);
    const counts = summary();
    await settle(db, job, new Error("Connection reset"), counts);

    const after = await state(sourceId, job.id);
    expect(after.source.status).toBe("processing");
    expect(after.job).toMatchObject({ status: "queued", attempts: 2, locked_at: null });
    expect(secondsFromNow(after.job.run_at)).toBeGreaterThan(backoffSeconds(2) - 10);
    expect(counts.retried).toBe(1);
  });

  it("fails the job and its source on the last attempt", async () => {
    const { sourceId, job } = await running(5);
    const counts = summary();
    await settle(db, job, new Error("Connection reset"), counts);

    const after = await state(sourceId, job.id);
    expect(after.source).toEqual({ status: "failed", error_code: "failed", error_params: {} });
    expect(after.job.status).toBe("failed");
    expect(counts.failed).toBe(1);
  });

  it("fails at once on a permanent error, keeping its code and details", async () => {
    const { sourceId, job } = await running(1);
    const counts = summary();
    await settle(db, job, new PermanentJobError("URL refused", "urlRefused", "Refused", { reason: "blocked" }), counts);

    const after = await state(sourceId, job.id);
    expect(after.source).toEqual({ status: "failed", error_code: "urlRefused", error_params: { reason: "blocked" } });
    expect(after.job.status).toBe("failed");
  });
});

describe("retrying a source that waits for an AI model", () => {
  it("runs its waiting job now instead of hours later", async () => {
    const { sourceId, job } = await running(1);
    await db.from("sources").update({ status: "needs_model" }).eq("id", sourceId);
    const later = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
    await db
      .from("jobs")
      .update({ status: "queued", locked_at: null, run_at: later, dedupe_key: `ingest_extract:${sourceId}` })
      .eq("id", job.id);

    const retried = await owner.client.rpc("retry_source", { source: sourceId });
    expect(retried.error).toBeNull();
    const after = await db.from("jobs").select("status, run_at").eq("id", job.id).single();
    // Done at once, so no job runner on this database tries the made-up page.
    await db.from("jobs").update({ status: "done" }).eq("id", job.id);
    expect(after.data?.status).toBe("queued");
    expect(secondsFromNow(after.data!.run_at)).toBeLessThan(5);
    expect((await state(sourceId, job.id)).source.status).toBe("pending");
  });
});

// These run inside a transaction that is rolled back, so claiming cannot take
// or change anyone else's jobs for good.
describe("claiming jobs", () => {
  it("fails a job whose runner died on its last attempt, and its source", async () => {
    const source = await db
      .from("sources")
      .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: "https://example.test/stale", status: "processing" })
      .select("id")
      .single();
    if (source.error) throw source.error;

    await inRolledBackTransaction(async (pg) => {
      const insert = `insert into public.jobs (workspace_id, type, payload, status, locked_at, attempts, max_attempts)
        values ($1, 'ingest_extract', jsonb_build_object('source_id', $2::text), 'running', now() - interval '11 minutes', $3, 5)
        returning id`;
      const exhausted = (await pg.query<{ id: string }>(insert, [ws, source.data.id, 5])).rows[0]!.id;
      const retryable = (await pg.query<{ id: string }>(insert, [ws, crypto.randomUUID(), 2])).rows[0]!.id;

      const claimed = await pg.query<{ id: string; attempts: number }>("select id, attempts from public.claim_jobs(20)");
      expect(claimed.rows.map((row) => row.id)).not.toContain(exhausted);
      expect(claimed.rows).toContainEqual({ id: retryable, attempts: 3 });

      const job = await pg.query("select status, locked_at from public.jobs where id = $1", [exhausted]);
      expect(job.rows[0]).toEqual({ status: "failed", locked_at: null });
      const failed = await pg.query("select status, error_code from public.sources where id = $1", [source.data.id]);
      expect(failed.rows[0]).toEqual({ status: "failed", error_code: "failed" });
    });
  });

  it("pulls a waiting job forward when it is queued again, keeping its attempts", async () => {
    await inRolledBackTransaction(async (pg) => {
      const key = `test:${crypto.randomUUID()}`;
      await pg.query(
        `insert into public.jobs (workspace_id, type, dedupe_key, status, run_at, attempts)
         values ($1, 'ingest_embed', $2, 'queued', now() + interval '1 hour', 2)`,
        [ws, key],
      );
      await pg.query("select public.enqueue_job($1, 'ingest_embed', '{}'::jsonb, $2)", [ws, key]);
      const { rows } = await pg.query<{ attempts: number; due: boolean }>(
        "select attempts, run_at <= now() as due from public.jobs where dedupe_key = $1",
        [key],
      );
      expect(rows[0]).toEqual({ attempts: 2, due: true });
    });
  });

  it("leaves a running job alone when it is queued again", async () => {
    await inRolledBackTransaction(async (pg) => {
      const key = `test:${crypto.randomUUID()}`;
      await pg.query(
        `insert into public.jobs (workspace_id, type, dedupe_key, status, locked_at, attempts)
         values ($1, 'ingest_embed', $2, 'running', now(), 1)`,
        [ws, key],
      );
      await pg.query("select public.enqueue_job($1, 'ingest_embed', '{}'::jsonb, $2)", [ws, key]);
      const { rows } = await pg.query("select status, attempts from public.jobs where dedupe_key = $1", [key]);
      expect(rows[0]).toEqual({ status: "running", attempts: 1 });
    });
  });
});

describe("settling a campaign's jobs", () => {
  async function campaignJob(type: Job["type"], status: "generating" | "ready", payload: (campaign: string, post: string) => Record<string, unknown>) {
    const campaign = await db
      .from("campaigns")
      .insert({ workspace_id: ws, name: "Jobs", audience: "All", objective: "awareness", languages: ["en"], channels: ["bluesky"], desired_action: "learn_more", status })
      .select("id")
      .single();
    if (campaign.error) throw campaign.error;
    const post = await db
      .from("post_variants")
      .insert({ workspace_id: ws, campaign_id: campaign.data.id, channel: "bluesky", language: "en", busy: true })
      .select("id")
      .single();
    if (post.error) throw post.error;
    const job = await db
      .from("jobs")
      .insert({ workspace_id: ws, type, payload: payload(campaign.data.id, post.data.id) as never, status: "running", locked_at: new Date().toISOString(), attempts: 1 })
      .select("*")
      .single();
    if (job.error) throw job.error;
    return { campaign: campaign.data.id, post: post.data.id, job: job.data as Job };
  }
  const read = async (campaign: string, post: string) => ({
    campaign: (await db.from("campaigns").select("status, error_code").eq("id", campaign).single()).data,
    busy: (await db.from("post_variants").select("busy").eq("id", post).single()).data?.busy,
  });

  it("shows a generating campaign as waiting for AI", async () => {
    const { campaign, post, job } = await campaignJob("generate_campaign", "generating", (c) => ({ campaign_id: c }));
    await settle(db, job, new WaitForModelError("No model"), summary());
    expect(await read(campaign, post)).toEqual({ campaign: { status: "needs_model", error_code: "waitingForModel" }, busy: true });
  });

  it("fails a generating campaign on a permanent error", async () => {
    const { campaign, post, job } = await campaignJob("transcreate_campaign", "generating", (c) => ({ campaign_id: c, language: "ko" }));
    await settle(db, job, new PermanentJobError("Broken", "failed"), summary());
    expect((await read(campaign, post)).campaign).toEqual({ status: "failed", error_code: "failed" });
  });

  it("frees a post whose rewrite failed, and leaves a finished campaign as it was", async () => {
    const { campaign, post, job } = await campaignJob("rewrite_post", "ready", (c, p) => ({ campaign_id: c, post_id: p, instruction: "" }));
    await settle(db, job, new PermanentJobError("Broken", "failed"), summary());
    expect(await read(campaign, post)).toEqual({ campaign: { status: "ready", error_code: null }, busy: false });
  });

  it("keeps a post busy while its rewrite waits for AI", async () => {
    const { campaign, post, job } = await campaignJob("rewrite_post", "ready", (c, p) => ({ campaign_id: c, post_id: p, instruction: "" }));
    await settle(db, job, new WaitForModelError("No model"), summary());
    expect(await read(campaign, post)).toEqual({ campaign: { status: "ready", error_code: null }, busy: true });
  });
});
