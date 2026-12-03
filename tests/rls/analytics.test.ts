import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MOCK_COUNTS } from "@/lib/analytics/mock";
import type { AnalyticsAdapter } from "@/lib/channels/analytics";
import { handlers } from "@/lib/jobs/handlers";
import { setAnalyticsDepsForTests } from "@/lib/jobs/handlers/analytics";
import type { Job } from "@/lib/jobs/runner";
import { RetryLaterError } from "@/lib/jobs/errors";
import { encrypt } from "@/lib/security/crypto";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { inRolledBackTransaction } from "./database";
import { drain } from "./insights-helpers";

const db = serviceClient();
let owner: TestUser;
let editor: TestUser;
let reviewer: TestUser;
let outsider: TestUser;

beforeAll(async () => {
  [owner, editor, reviewer, outsider] = await Promise.all([
    createUser("analytics-owner"),
    createUser("analytics-editor"),
    createUser("analytics-reviewer"),
    createUser("analytics-outsider"),
  ]);
  await createWorkspace(outsider, "Someone else's");
});
afterAll(deleteCreatedUsers);
afterEach(() => setAnalyticsDepsForTests({}));

async function workspace(name: string) {
  const ws = await createWorkspace(owner, name);
  await addMember(owner, ws, editor, "editor");
  await addMember(owner, ws, reviewer, "reviewer");
  return ws;
}

async function connect(ws: string, provider: "instagram" | "facebook" | "bluesky" | "linkedin", external = `mock-${provider}-${crypto.randomUUID()}`) {
  const { data, error } = await owner.client.rpc("connect_social_account", {
    ws,
    account_provider: provider,
    account_external_id: external,
    account_display_name: `${provider} test account`,
    account_handle: null as unknown as string,
    access_enc: encrypt("access-token"),
    refresh_enc: null as unknown as string,
    access_expires: new Date(Date.now() + 86_400_000).toISOString(),
    refresh_expires: null as unknown as string,
    account_scopes: [],
    account_meta: { mock: true },
  });
  if (error) throw error;
  return data as string;
}

async function items(ws: string, account?: string) {
  let query = db.from("content_items").select("*").eq("workspace_id", ws).order("published_at");
  if (account) query = query.eq("social_account_id", account);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

async function requestSync(user: TestUser, ws: string) {
  return user.client.rpc("request_analytics_sync", { ws });
}

/** What the six-hourly schedule queues, without spending anyone's "Sync now" allowance. */
async function queueSync(ws: string) {
  const { data } = await db.from("social_accounts").select("id").eq("workspace_id", ws).eq("status", "active");
  for (const account of data ?? []) {
    const { error } = await db.rpc("enqueue_job", { ws, job: "sync_account_media", job_payload: { account: account.id }, key: `sync_account_media:${account.id}` });
    if (error) throw error;
  }
}

/** A post the app published to `account`, as the publish job leaves it. */
async function publishedPost(ws: string, account: string, external: string, type: "promotional" | null = null) {
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "Spring", audience: "All", objective: "promotion", languages: ["en"], channels: ["bluesky"], desired_action: "learn_more", status: "ready", content_type: type })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const post = await db
    .from("post_variants")
    .insert({ workspace_id: ws, campaign_id: campaign.data.id, channel: "bluesky", language: "en", caption: "Spring sale: 20% off", status: "approved" })
    .select("id, content_type, content_type_source")
    .single();
  if (post.error) throw post.error;
  const version = await db
    .from("post_versions")
    .insert({ workspace_id: ws, post_variant_id: post.data.id, version: 1, snapshot: {}, content_hash: "a".repeat(64) })
    .select("id")
    .single();
  if (version.error) throw version.error;
  const scheduled = await db
    .from("scheduled_posts")
    .insert({ workspace_id: ws, post_variant_id: post.data.id, post_version_id: version.data.id, social_account_id: account, scheduled_at: new Date().toISOString(), idempotency_key: crypto.randomUUID(), status: "publishing" })
    .select("id")
    .single();
  if (scheduled.error) throw scheduled.error;
  const done = await db
    .from("scheduled_posts")
    .update({ status: "published", external_post_id: external, permalink: `https://bsky.app/profile/x/post/${external.split("/").pop()}`, published_at: new Date().toISOString() })
    .eq("id", scheduled.data.id);
  if (done.error) throw done.error;
  return { campaign: campaign.data.id, post: post.data.id, scheduled: scheduled.data.id };
}

describe("importing a mock Instagram account", () => {
  let ws: string;
  let account: string;
  beforeAll(async () => {
    ws = await workspace("Imports");
    account = await connect(ws, "instagram");
    expect((await requestSync(editor, ws)).data).toBe(1);
    await drain(ws);
  });

  it("imports its 36 videos with types, languages and captions", async () => {
    const imported = await items(ws, account);
    expect(imported).toHaveLength(MOCK_COUNTS.instagram);
    for (const item of imported) {
      expect(item).toMatchObject({ origin: "imported", provider: "instagram", content_type_source: "classifier", language_source: "classifier" });
      expect(["reel", "video"]).toContain(item.media_kind);
      expect(item.content_type).not.toBeNull();
      expect(item.classified_at).not.toBeNull();
      expect(item.caption.length).toBeGreaterThan(0);
    }
    const sync = await db.from("analytics_syncs").select("status, item_count").eq("social_account_id", account).single();
    expect(sync.data).toEqual({ status: "ok", item_count: MOCK_COUNTS.instagram });
  });

  it("reads metrics into a daily snapshot and the latest columns", async () => {
    const imported = await items(ws, account);
    expect(imported.every((item) => item.latest_views !== null && item.metrics_at !== null)).toBe(true);
    const snapshots = await db.from("metric_snapshots").select("content_item_id, day").eq("workspace_id", ws);
    expect(snapshots.data).toHaveLength(MOCK_COUNTS.instagram);
    // A second pass the same day replaces, never duplicates.
    await queueSync(ws);
    await drain(ws);
    expect((await db.from("metric_snapshots").select("content_item_id").eq("workspace_id", ws)).data).toHaveLength(MOCK_COUNTS.instagram);
    expect(await items(ws, account)).toHaveLength(MOCK_COUNTS.instagram);
  });

  it("is readable by members only, and writable by nobody directly", async () => {
    for (const user of [owner, editor, reviewer]) {
      expect((await user.client.from("content_items").select("id").eq("workspace_id", ws)).data).toHaveLength(MOCK_COUNTS.instagram);
      expect((await user.client.from("metric_snapshots").select("day").eq("workspace_id", ws)).data!.length).toBeGreaterThan(0);
      expect((await user.client.from("analytics_syncs").select("status").eq("workspace_id", ws)).data).toHaveLength(1);
    }
    expect((await outsider.client.from("content_items").select("id").eq("workspace_id", ws)).data).toEqual([]);
    expect((await outsider.client.from("metric_snapshots").select("day").eq("workspace_id", ws)).data).toEqual([]);
    const [item] = await items(ws, account);
    const write = await owner.client.from("content_items").update({ latest_views: 1 }).eq("id", item!.id).select("id");
    expect(write.data ?? []).toEqual([]);
    const insert = await owner.client.from("metric_snapshots").insert({ content_item_id: item!.id, workspace_id: ws, day: "2020-01-01" });
    expect(insert.error).not.toBeNull();
  });

  it("lets owners and editors label an item, which the classifier then leaves alone", async () => {
    const [item] = await items(ws, account);
    expect((await editor.client.rpc("set_item_content_type", { item: item!.id, new_type: "social_proof" })).error).toBeNull();
    for (const user of [reviewer, outsider]) {
      expect((await user.client.rpc("set_item_content_type", { item: item!.id, new_type: "promotional" })).error?.code).toBe("42501");
    }
    await db.from("content_items").update({ classified_at: null }).eq("id", item!.id);
    await db.rpc("enqueue_job", { ws, job: "classify_content", job_payload: {}, key: `classify_content:${ws}` });
    await drain(ws, ["classify_content"]);
    const after = await db.from("content_items").select("content_type, content_type_source").eq("id", item!.id).single();
    expect(after.data).toEqual({ content_type: "social_proof", content_type_source: "person" });
  });

  it("refuses Sync now to reviewers and outsiders, and limits how often it runs", async () => {
    expect((await requestSync(reviewer, ws)).error?.code).toBe("42501");
    expect((await requestSync(outsider, ws)).error?.code).toBe("42501");
    let limited = false;
    for (let i = 0; i < 8 && !limited; i++) limited = (await requestSync(editor, ws)).error?.message === "rate_limited";
    expect(limited).toBe(true);
  });

  it("deletes the imported videos when the account is disconnected", async () => {
    const ws2 = await workspace("Disconnect");
    const ig = await connect(ws2, "instagram");
    await queueSync(ws2);
    await drain(ws2);
    expect((await items(ws2, ig)).length).toBe(MOCK_COUNTS.instagram);
    expect((await owner.client.rpc("disconnect_social_account", { account: ig })).error).toBeNull();
    expect(await items(ws2, ig)).toEqual([]);
    expect((await db.from("metric_snapshots").select("day").eq("workspace_id", ws2)).data).toEqual([]);
    expect((await db.from("analytics_syncs").select("status").eq("social_account_id", ig)).data).toEqual([]);
  });
});

describe("the app's own posts", () => {
  it("become items when published, linked to their post and campaign, with syncs an hour, a day and a week later", async () => {
    const ws = await workspace("Own posts");
    const account = await connect(ws, "bluesky", "did:plc:analytics");
    const { campaign, post, scheduled } = await publishedPost(ws, account, "at://did:plc:analytics/app.bsky.feed.post/3k1", "promotional");
    const [item] = await items(ws, account);
    expect(item).toMatchObject({
      origin: "app_post",
      provider: "bluesky",
      external_id: "at://did:plc:analytics/app.bsky.feed.post/3k1",
      scheduled_post_id: scheduled,
      post_variant_id: post,
      campaign_id: campaign,
      media_kind: "image",
      language: "en",
      content_type: "promotional",
      content_type_source: "campaign",
    });
    const jobs = await db.from("jobs").select("dedupe_key, run_at, payload").eq("workspace_id", ws).eq("type", "sync_metrics").order("run_at");
    expect(jobs.data!.map((job) => job.dedupe_key)).toEqual([`sync_metrics:${item!.id}:1h`, `sync_metrics:${item!.id}:24h`, `sync_metrics:${item!.id}:7d`]);
    for (const job of jobs.data!) {
      expect(Object.keys(job.payload as object).sort()).toEqual(["account", "item"]);
    }
  });

  it("follow their post's type unless a person labelled the item", async () => {
    const ws = await workspace("Follow");
    const account = await connect(ws, "bluesky", "did:plc:follow");
    const { post } = await publishedPost(ws, account, "at://did:plc:follow/app.bsky.feed.post/1");
    await owner.client.rpc("set_post_content_type", { post, new_type: "behind_the_scenes" });
    expect((await items(ws, account))[0]).toMatchObject({ content_type: "behind_the_scenes", content_type_source: "person" });
  });

  it("read Bluesky engagements through the adapter, never calling the network in mock mode", async () => {
    const ws = await workspace("Bluesky metrics");
    const account = await connect(ws, "bluesky", "did:plc:metrics");
    await publishedPost(ws, account, "at://did:plc:metrics/app.bsky.feed.post/1");
    const later = new Date(Date.now() + 3 * 86_400_000);
    setAnalyticsDepsForTests({ now: () => later });
    await queueSync(ws);
    await drain(ws);
    const [item] = await items(ws, account);
    expect(item!.latest_views).toBeNull();
    expect(item!.latest_likes).not.toBeNull();
  });
});

describe("what a platform refuses", () => {
  const failing = (code: "rate_limited" | "auth" | "scopes"): AnalyticsAdapter => ({
    provider: "instagram",
    metrics: true,
    imports: true,
    metricsScopes: [],
    primaryMetric: "views",
    batchSize: 25,
    listMedia: async () => ({ ok: false, code, message: `refused: ${code}`, retryAfterSec: 120 }),
    fetchMetrics: async () => ({ ok: false, code, message: code }),
  });

  async function runOnce(ws: string) {
    const { data } = await db.from("jobs").select("*").eq("workspace_id", ws).eq("type", "sync_account_media").eq("status", "queued").single();
    return handlers.sync_account_media({ db, job: { ...data, status: "running" } as Job });
  }

  it("waits when rate-limited, and records why", async () => {
    const ws = await workspace("Limited");
    const account = await connect(ws, "instagram");
    setAnalyticsDepsForTests({ adapters: { instagram: failing("rate_limited") } });
    await queueSync(ws);
    await expect(runOnce(ws)).rejects.toBeInstanceOf(RetryLaterError);
    const sync = await db.from("analytics_syncs").select("status, error_code").eq("social_account_id", account).single();
    expect(sync.data).toEqual({ status: "failed", error_code: "rate_limited" });
  });

  it("asks for a reconnect when the insights permission is missing", async () => {
    const ws = await workspace("Scopes");
    const account = await connect(ws, "instagram");
    setAnalyticsDepsForTests({ adapters: { instagram: failing("scopes") } });
    await queueSync(ws);
    await runOnce(ws);
    const sync = await db.from("analytics_syncs").select("status").eq("social_account_id", account).single();
    expect(sync.data?.status).toBe("needs_scopes");
  });

  it("marks LinkedIn as having no metrics", async () => {
    const ws = await workspace("LinkedIn");
    const account = await connect(ws, "linkedin");
    await queueSync(ws);
    await drain(ws);
    const sync = await db.from("analytics_syncs").select("status").eq("social_account_id", account).single();
    expect(sync.data?.status).toBe("unsupported");
  });
});

describe("a Meta data deletion request", () => {
  it("deletes everything that came from the account, the app's own posts' numbers too", async () => {
    const ws = await workspace("Wipe");
    const account = await connect(ws, "instagram", "17841400000009999");
    await db.from("social_accounts").update({ meta: { mock: true, igUserId: "17841400000009999" } }).eq("id", account);
    await queueSync(ws);
    await drain(ws);
    expect((await items(ws, account)).length).toBe(MOCK_COUNTS.instagram);
    // An app post on the same account.
    await publishedPost(ws, account, "18000000000009999");
    expect((await items(ws, account)).length).toBe(MOCK_COUNTS.instagram + 1);
    const { data, error } = await db.rpc("revoke_meta_accounts", { meta_user: "17841400000009999", wipe: true });
    expect(error).toBeNull();
    expect(data).toBe(1);
    expect(await items(ws, account)).toEqual([]);
    // A post already on its way out finishes after the wipe; it brings no item back.
    await publishedPost(ws, account, "18000000000009998");
    expect(await items(ws, account)).toEqual([]);
  });
});

describe("housekeeping", () => {
  it("syncs every account every six hours and thins old snapshots to one a week", () =>
    inRolledBackTransaction(async (pg) => {
      const jobs = await pg.query("select jobname, schedule from cron.job where jobname in ('analytics-sync', 'metric-snapshots-thin') order by jobname");
      expect(jobs.rows).toEqual([
        { jobname: "analytics-sync", schedule: "41 */6 * * *" },
        { jobname: "metric-snapshots-thin", schedule: "29 4 * * *" },
      ]);
      const ws = (await pg.query("insert into public.workspaces (name) values ('Thin') returning id")).rows[0].id;
      const account = (
        await pg.query(
          "insert into public.social_accounts (workspace_id, provider, external_id, display_name) values ($1, 'instagram', 'thin', 'x') returning id",
          [ws],
        )
      ).rows[0].id;
      const item = (
        await pg.query(
          "insert into public.content_items (workspace_id, origin, social_account_id, provider, external_id, media_kind, published_at) values ($1, 'imported', $2, 'instagram', 'v1', 'reel', now() - interval '90 days') returning id",
          [ws, account],
        )
      ).rows[0].id;
      // Daily readings for the last 80 days.
      await pg.query(
        "insert into public.metric_snapshots (content_item_id, workspace_id, day, views) select $1, $2, current_date - d, 100 + d from generate_series(0, 79) d",
        [item, ws],
      );
      await pg.query("select private.thin_metric_snapshots()");
      const kept = (await pg.query("select day from public.metric_snapshots where content_item_id = $1 order by day", [item])).rows.map((row) => row.day as Date);
      const recent = kept.filter((day) => day.getTime() >= Date.now() - 31 * 86_400_000);
      const old = kept.filter((day) => day.getTime() < Date.now() - 31 * 86_400_000);
      expect(recent.length).toBeGreaterThanOrEqual(30);
      // At most one reading per ISO week once older than 30 days.
      const weeks = new Set(old.map((day) => { const d = new Date(day); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }));
      expect(old.length).toBe(weeks.size);
      expect(old.length).toBeGreaterThan(3);
    }));
});

describe("what the M16 review found", () => {
  it("lets a post's second type change reach its items too", async () => {
    const ws = await workspace("Second change");
    const account = await connect(ws, "bluesky", "did:plc:second");
    const { post } = await publishedPost(ws, account, "at://did:plc:second/app.bsky.feed.post/1");
    await owner.client.rpc("set_post_content_type", { post, new_type: "behind_the_scenes" });
    await owner.client.rpc("set_post_content_type", { post, new_type: "interactive" });
    expect((await items(ws, account))[0]).toMatchObject({ content_type: "interactive", content_type_source: "person" });
  });

  it("never writes imported videos back for an account that was disconnected meanwhile", async () => {
    const ws = await workspace("Late import");
    const ig = await connect(ws, "instagram");
    expect((await owner.client.rpc("disconnect_social_account", { account: ig })).error).toBeNull();
    const late = await db.from("content_items").insert({ workspace_id: ws, origin: "imported", social_account_id: ig, provider: "instagram", external_id: "late-1", media_kind: "reel", published_at: new Date().toISOString() }).select("id");
    expect(late.error).toBeNull();
    expect(late.data).toEqual([]);
    expect(await items(ws, ig)).toEqual([]);
  });

  it("does not restart an import already under way", async () => {
    const ws = await workspace("Under way");
    const ig = await connect(ws, "instagram");
    await db.rpc("enqueue_job", { ws, job: "sync_account_media", job_payload: { account: ig, cursor: "25", page: 1 }, key: `sync_account_media:${ig}` });
    expect((await requestSync(owner, ws)).data).toBe(0);
    const job = await db.from("jobs").select("payload").eq("dedupe_key", `sync_account_media:${ig}`).single();
    expect(job.data?.payload).toMatchObject({ cursor: "25", page: 1 });
  });
});

describe("real accounts on a server in mock mode", () => {
  it("are left alone: no made-up numbers land on a real post", async () => {
    const ws = await workspace("Real account");
    const account = await connect(ws, "bluesky", "did:plc:real-owner");
    // A real account: no mock marker.
    await db.from("social_accounts").update({ meta: { pds: "https://bsky.social" } }).eq("id", account);
    await publishedPost(ws, account, "at://did:plc:real-owner/app.bsky.feed.post/1");
    const before = await items(ws, account);
    await queueSync(ws);
    await drain(ws);
    const after = await items(ws, account);
    expect(after.map((item) => [item.id, item.latest_views, item.metrics_at])).toEqual(before.map((item) => [item.id, item.latest_views, item.metrics_at]));
    expect((await db.from("metric_snapshots").select("day").in("content_item_id", after.map((item) => item.id))).data).toEqual([]);
  });
});
