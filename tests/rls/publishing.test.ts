import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ChannelAdapter, PublishResult } from "@/lib/channels/adapter";
import { ReconnectError } from "@/lib/channels/adapter";
import { RetryLaterError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import { setPublishDepsForTests } from "@/lib/jobs/handlers/publish";
import type { Job } from "@/lib/jobs/runner";
import { decrypt, encrypt } from "@/lib/security/crypto";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Connected accounts and the publishing queue: who may connect and schedule,
// that tokens never reach the browser, and how a publish ends, resumes or
// stops for a person to check. Channels are mocked (CHANNELS_MOCK=1) unless a
// test swaps in its own adapter.

const DENIED = "42501";
const db = serviceClient();

let owner: TestUser;
let editor: TestUser;
let reviewer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  [owner, editor, reviewer, stranger] = await Promise.all([
    createUser("publish-owner"),
    createUser("publish-editor"),
    createUser("publish-reviewer"),
    createUser("publish-stranger"),
  ]);
});
afterAll(deleteCreatedUsers);
afterEach(() => setPublishDepsForTests({}));

async function team(name: string) {
  const ws = await createWorkspace(owner, name);
  await addMember(owner, ws, editor, "editor");
  await addMember(owner, ws, reviewer, "reviewer");
  return ws;
}

const connect = (user: TestUser, ws: string, provider: "bluesky" | "instagram" = "bluesky", external = "did:plc:test") =>
  user.client.rpc("connect_social_account", {
    ws,
    account_provider: provider,
    account_external_id: external,
    account_display_name: "Studio",
    account_handle: "studio.example.test",
    access_enc: encrypt("access-token"),
    refresh_enc: encrypt("refresh-token"),
    access_expires: new Date(Date.now() + 3_600_000).toISOString(),
    refresh_expires: null as unknown as string,
    account_scopes: [],
    account_meta: {},
  });

/** An approved Bluesky post with its image exported, approved by the owner after the editor submitted it. */
async function approvedPost(ws: string, { images = true }: { images?: boolean } = {}) {
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "Publish", audience: "All", objective: "promotion", languages: ["en"], channels: ["bluesky"], desired_action: "learn_more", status: "ready" })
    .select("id")
    .single();
  const post = await db
    .from("post_variants")
    .insert({ workspace_id: ws, campaign_id: campaign.data!.id, channel: "bluesky", language: "en", headline: "Spring", caption: "Spring sale.", cta: "Shop", slides: [], checked_at: new Date().toISOString() })
    .select("id")
    .single();
  const id = post.data!.id;
  await editor.client.rpc("transition_post", { post: id, to_status: "in_review" });
  const version = ((await owner.client.rpc("transition_post", { post: id, to_status: "approved" })).data as { version_id: string }).version_id;
  if (images) {
    await db.from("rendered_assets").insert({
      workspace_id: ws,
      post_version_id: version,
      channel: "bluesky",
      slide_index: 0,
      ratio: "1:1",
      width: 1080,
      height: 1080,
      storage_path: `${ws}/${version}/0-1x1.jpg`,
    });
  }
  return { post: id, version, campaign: campaign.data!.id };
}

const schedule = (user: TestUser, post: string, account: string, at = new Date(Date.now() + 3_600_000)) =>
  user.client.rpc("schedule_post", { post, account, publish_at: at.toISOString(), ai_label: false });

async function job(scheduled: string): Promise<Job> {
  const { data } = await db.from("jobs").select("*").eq("dedupe_key", `publish_post:${scheduled}`).single();
  return data as Job;
}
const run = async (scheduled: string) => handlers.publish_post({ db, job: await job(scheduled) });
const row = async (scheduled: string) => (await db.from("scheduled_posts").select("*").eq("id", scheduled).single()).data!;
const postStatus = async (post: string) => (await db.from("post_variants").select("status").eq("id", post).single()).data?.status;

/** An adapter whose publish does whatever the test needs. */
function adapter(publish: ChannelAdapter["publish"], refresh?: ChannelAdapter["refreshToken"]): Record<string, ChannelAdapter> {
  return { bluesky: { provider: "bluesky", connectType: "app_password", validate: () => [], publish, refreshToken: refresh } };
}

describe("connected accounts", () => {
  it("are connected by owners, and their tokens never reach the browser", async () => {
    const ws = await team("Accounts");
    expect((await connect(editor, ws)).error?.code).toBe(DENIED);
    expect((await connect(stranger, ws)).error?.code).toBe(DENIED);
    const bad = await owner.client.rpc("connect_social_account", {
      ws,
      account_provider: "bluesky",
      account_external_id: "x",
      account_display_name: "x",
      account_handle: "x",
      access_enc: "plain-token",
      refresh_enc: null as unknown as string,
      access_expires: null as unknown as string,
      refresh_expires: null as unknown as string,
      account_scopes: [],
      account_meta: {},
    });
    expect(bad.error?.message).toBe("invalid_account");
    const { data: id, error } = await connect(owner, ws);
    expect(error).toBeNull();

    // Members see the account, not its tokens.
    const visible = await editor.client.from("social_accounts").select("id, provider, display_name, status").eq("id", id!);
    expect(visible.data).toEqual([{ id, provider: "bluesky", display_name: "Studio", status: "active" }]);
    expect((await editor.client.from("social_accounts").select("access_token_enc").eq("id", id!)).error?.code).toBe(DENIED);
    expect((await owner.client.from("social_accounts").select("*").eq("id", id!)).error?.code).toBe(DENIED);
    expect((await reviewer.client.from("social_accounts_safe").select("handle").eq("id", id!)).data).toEqual([{ handle: "studio.example.test" }]);
    expect((await stranger.client.from("social_accounts_safe").select("id").eq("id", id!)).data).toEqual([]);
    const stored = await db.from("social_accounts").select("access_token_enc").eq("id", id!).single();
    expect(decrypt(stored.data!.access_token_enc!)).toBe("access-token");

    // Connecting it again refreshes it rather than adding another.
    expect((await connect(owner, ws)).data).toBe(id);
    const { data: audit } = await db.from("audit_log").select("action").eq("entity_id", id!);
    expect(audit?.map((entry) => entry.action)).toEqual(["account.connected", "account.connected"]);
  });

  it("are disconnected by owners, which deletes their tokens and cancels what was queued", async () => {
    const ws = await team("Disconnect");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account)).data as string;
    expect((await editor.client.rpc("disconnect_social_account", { account })).error?.code).toBe(DENIED);
    expect((await owner.client.rpc("disconnect_social_account", { account })).error).toBeNull();
    const { data } = await db.from("social_accounts").select("status, access_token_enc, refresh_token_enc").eq("id", account).single();
    expect(data).toEqual({ status: "disconnected", access_token_enc: null, refresh_token_enc: null });
    expect((await row(scheduled)).status).toBe("cancelled");
    expect((await job(scheduled)).status).toBe("done");
    expect(await postStatus(post)).toBe("approved");
  });
});

describe("scheduling", () => {
  it("is for owners and editors, approved posts only, on an account of the post's channel, once per version and account", async () => {
    const ws = await team("Schedule");
    const account = (await connect(owner, ws)).data!;
    const instagram = (await connect(owner, ws, "instagram", "1784")).data!;
    const { post, version } = await approvedPost(ws);
    expect((await schedule(reviewer, post, account)).error?.code).toBe(DENIED);
    expect((await schedule(editor, post, instagram)).error?.message).toBe("wrong_channel");

    const at = new Date(Date.now() + 2 * 3_600_000);
    const { data: scheduled, error } = await schedule(editor, post, account, at);
    expect(error).toBeNull();
    expect(await row(scheduled as string)).toMatchObject({ status: "scheduled", post_version_id: version, idempotency_key: `${version}:${account}` });
    expect(new Date((await job(scheduled as string)).run_at).getTime()).toBe(at.getTime());
    expect(await postStatus(post)).toBe("scheduled");
    expect((await schedule(editor, post, account)).error?.message).toBe("already_scheduled");

    // A draft cannot be scheduled.
    await editor.client.rpc("reopen_post", { post });
    expect((await schedule(editor, post, account)).error?.message).toBe("not_approved");
    // Reopening cancelled what was queued from the approved version.
    expect((await row(scheduled as string)).status).toBe("cancelled");
  });

  it("can be moved while waiting, cancelled, and tried again after a failure", async () => {
    const ws = await team("Reschedule");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account)).data as string;
    const later = new Date(Date.now() + 5 * 3_600_000);
    expect((await reviewer.client.rpc("reschedule_post", { scheduled, publish_at: later.toISOString() })).error?.code).toBe(DENIED);
    expect((await editor.client.rpc("reschedule_post", { scheduled, publish_at: later.toISOString() })).error).toBeNull();
    expect(new Date((await row(scheduled)).scheduled_at).getTime()).toBe(later.getTime());
    expect(new Date((await job(scheduled)).run_at).getTime()).toBe(later.getTime());

    expect((await editor.client.rpc("cancel_scheduled_post", { scheduled })).error).toBeNull();
    expect((await row(scheduled)).status).toBe("cancelled");
    expect(await postStatus(post)).toBe("approved");
    expect((await editor.client.rpc("reschedule_post", { scheduled, publish_at: later.toISOString() })).error?.message).toBe("not_scheduled");

    // Scheduling the same pair again reuses the row.
    expect((await schedule(editor, post, account)).data).toBe(scheduled);
    await db.from("scheduled_posts").update({ status: "failed", last_error: "x" }).eq("id", scheduled);
    expect((await editor.client.rpc("retry_scheduled_post", { scheduled })).error).toBeNull();
    expect(await row(scheduled)).toMatchObject({ status: "scheduled", attempts: 0, last_error: null });
    expect((await job(scheduled)).status).toBe("queued");
  });
});

describe("publishing", () => {
  it("posts the approved version, keeps its link and tells whoever scheduled it", async () => {
    const ws = await team("Publish");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    await run(scheduled);
    const done = await row(scheduled);
    expect(done).toMatchObject({ status: "published", attempts: 1 });
    expect(done.permalink).toMatch(/^https:\/\/example\.test\/bluesky\//);
    expect(await postStatus(post)).toBe("published");
    const { data: notes } = await editor.client.from("notifications").select("kind").eq("workspace_id", ws).eq("kind", "published");
    expect(notes).toHaveLength(1);
    const { data: audit } = await db.from("audit_log").select("action").eq("entity_id", scheduled);
    expect(audit?.map((entry) => entry.action).sort()).toEqual(["post.published", "post.scheduled"]);
    // It is not posted a second time.
    expect((await schedule(editor, post, account)).error?.message).toBe("already_published");
    await run(scheduled);
    expect((await row(scheduled)).external_post_id).toBe(done.external_post_id);
  });

  it("fails with a reason when the images were never exported", async () => {
    const ws = await team("No images");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws, { images: false });
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    await run(scheduled);
    expect(await row(scheduled)).toMatchObject({ status: "failed", error_code: "images_missing" });
    expect(await postStatus(post)).toBe("failed");
  });

  it("waits for a platform still processing, saving where it got to", async () => {
    const ws = await team("Pending");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    setPublishDepsForTests({ adapters: adapter(async () => ({ status: "pending", state: { container: "c1" }, retryAfterSec: 30 })) });
    await expect(run(scheduled)).rejects.toBeInstanceOf(RetryLaterError);
    expect(await row(scheduled)).toMatchObject({ status: "publishing", provider_state: { container: "c1" } });
    // The next run resumes from that state.
    let seen: unknown;
    setPublishDepsForTests({
      adapters: adapter(async (_account, _post, state, context) => {
        seen = state;
        await context.checkpoint({ ...state, finalSent: true });
        return { status: "published", externalId: "p1", permalink: "https://example.test/p1" };
      }),
    });
    await run(scheduled);
    expect(seen).toEqual({ container: "c1" });
    expect((await row(scheduled)).status).toBe("published");
  });

  it("backs off after a temporary error, and gives up after five attempts", async () => {
    const ws = await team("Retry");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    setPublishDepsForTests({ adapters: adapter(async () => ({ status: "failed", retryable: true, error: "HTTP 503" })) });
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 4; attempt++) {
      const error = await run(scheduled).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(RetryLaterError);
      waits.push((error as RetryLaterError).retryAfterSeconds);
      expect(await row(scheduled)).toMatchObject({ status: "scheduled", attempts: attempt, last_error: "HTTP 503" });
    }
    expect(waits).toEqual([60, 300, 900, 900]);
    await run(scheduled);
    expect(await row(scheduled)).toMatchObject({ status: "failed", attempts: 5, last_error: "HTTP 503" });
    const permanent = await team("Refused");
    const refusedAccount = (await connect(owner, permanent)).data!;
    const second = await approvedPost(permanent);
    const refused = (await schedule(editor, second.post, refusedAccount, new Date())).data as string;
    setPublishDepsForTests({ adapters: adapter(async () => ({ status: "failed", retryable: false, error: "Invalid image", code: "invalid_media" })) });
    await run(refused);
    expect(await row(refused)).toMatchObject({ status: "failed", attempts: 1, error_code: "invalid_media" });
  });

  it("marks the account when the platform no longer accepts its sign-in, and waits out a platform's limit without using attempts", async () => {
    const ws = await team("Reconnect");
    const account = (await connect(owner, ws)).data!;
    const first = await approvedPost(ws);
    const refused = (await schedule(editor, first.post, account, new Date())).data as string;
    setPublishDepsForTests({ adapters: adapter(async () => ({ status: "failed", retryable: false, error: "Token revoked", code: "reconnect" })) });
    await run(refused);
    expect(await row(refused)).toMatchObject({ status: "failed", error_code: "reconnect" });
    expect((await db.from("social_accounts").select("status").eq("id", account).single()).data?.status).toBe("needs_reconnect");

    await db.from("social_accounts").update({ status: "active" }).eq("id", account);
    const second = await approvedPost(ws);
    const limited = (await schedule(editor, second.post, account, new Date())).data as string;
    setPublishDepsForTests({
      adapters: adapter(async () => ({ status: "failed", retryable: true, error: "Daily limit reached", code: "quota", retryAfterSec: 3600 })),
    });
    for (let i = 0; i < 6; i++) {
      const error = await run(limited).catch((caught: unknown) => caught);
      expect((error as RetryLaterError).retryAfterSeconds).toBe(3600);
    }
    expect(await row(limited)).toMatchObject({ status: "scheduled", attempts: 0, error_code: "quota" });
  });

  it("never posts twice: a run that died after sending asks the channel, and stops for a person when it cannot tell", async () => {
    const ws = await team("Crash");
    const account = (await connect(owner, ws)).data!;
    const first = await approvedPost(ws);
    const sent = (await schedule(editor, first.post, account, new Date())).data as string;
    // The run checkpointed "final call sent" and then the process died.
    await db.from("scheduled_posts").update({ status: "publishing", provider_state: { finalSent: true, rkey: "3kexample", finished: ["c1"] }, attempts: 1 }).eq("id", sent);
    let seen: unknown;
    setPublishDepsForTests({
      adapters: adapter(async (_account, _post, state) => {
        // As every adapter does: it never sends the final request again, and cannot prove it went out.
        seen = state;
        return { status: "failed", retryable: false, error: "May already be live", code: "needs_attention" } satisfies PublishResult;
      }),
    });
    await run(sent);
    expect(seen).toMatchObject({ finalSent: true, rkey: "3kexample" });
    expect(await row(sent)).toMatchObject({ status: "needs_attention", error_code: "needs_attention" });
    const { data: notes } = await editor.client.from("notifications").select("kind").eq("workspace_id", ws).eq("kind", "needs_attention");
    expect(notes).toHaveLength(1);

    // A run that died after the channel answered with the post's id: the adapter finds it, so it is published.
    const known = await approvedPost(ws);
    const live = (await schedule(editor, known.post, account, new Date())).data as string;
    await db.from("scheduled_posts").update({ status: "publishing", provider_state: { finalSent: true, postId: "p9" }, attempts: 1 }).eq("id", live);
    setPublishDepsForTests({});
    await run(live);
    expect(await row(live)).toMatchObject({ status: "published", permalink: expect.stringMatching(/\/p9$/) });

    // The post went out but recording it failed: the next run asks again and finds it, rather than asking a person.
    const recorded = await approvedPost(ws);
    const unrecorded = (await schedule(editor, recorded.post, account, new Date())).data as string;
    setPublishDepsForTests({
      adapters: adapter(async (_account, _post, state, context) => {
        await context.checkpoint({ ...state, finalSent: true, postId: "p7" });
        // An id the column refuses stands in for a database that is briefly unreachable.
        return { status: "published", externalId: "p7\u0000", permalink: "https://example.test/p7" };
      }),
    });
    expect(await run(unrecorded).catch((caught: unknown) => caught)).toBeInstanceOf(RetryLaterError);
    expect(await row(unrecorded)).toMatchObject({ status: "publishing", error_code: "unexpected" });
    setPublishDepsForTests({});
    await run(unrecorded);
    expect(await row(unrecorded)).toMatchObject({ status: "published", permalink: expect.stringMatching(/\/p7$/) });

    // The adapter itself dies after sending: same outcome.
    const second = await approvedPost(ws);
    const crashing = (await schedule(editor, second.post, account, new Date())).data as string;
    setPublishDepsForTests({
      adapters: adapter(async (_account, _post, state, context) => {
        await context.checkpoint({ ...state, finalSent: true });
        throw new Error("socket hang up");
      }),
    });
    await run(crashing);
    expect((await row(crashing)).status).toBe("needs_attention");

    // Died before sending: it simply resumes.
    const third = await approvedPost(ws);
    const early = (await schedule(editor, third.post, account, new Date())).data as string;
    await db.from("scheduled_posts").update({ status: "publishing", provider_state: { uploaded: ["blob1"] }, attempts: 1 }).eq("id", early);
    setPublishDepsForTests({});
    await run(early);
    expect((await row(early)).status).toBe("published");

    // After checking the account, a person can try a "needs attention" post again. What lets the
    // channel spot a duplicate (Bluesky's record key) stays; the sent mark and Instagram's list of ready containers go.
    expect((await editor.client.rpc("retry_scheduled_post", { scheduled: sent })).error).toBeNull();
    expect(await row(sent)).toMatchObject({ status: "scheduled", provider_state: { rkey: "3kexample" } });
    expect((await row(sent)).provider_state).toEqual({ rkey: "3kexample" });
  });

  it("is not undone by a save that failed: a checkpoint that was not stored does not count as sent", async () => {
    const ws = await team("Checkpoint");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    setPublishDepsForTests({
      adapters: adapter(async (_account, _post, state, context) => {
        // A value the column refuses stands in for a database that is briefly unreachable.
        await context.checkpoint({ ...state, finalSent: true, broken: "\u0000" });
        return { status: "published", externalId: "never", permalink: "https://example.test/never" };
      }),
    });
    const error = await run(scheduled).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RetryLaterError);
    expect(await row(scheduled)).toMatchObject({ status: "scheduled", error_code: "retrying", provider_state: {} });
  });
});

describe("a publish run racing a person", () => {
  it("claims the post first: a cancel that lands later is refused, and one that landed first stops the run", async () => {
    const ws = await team("Race cancel");
    const account = (await connect(owner, ws)).data!;
    const first = await approvedPost(ws);
    const racing = (await schedule(editor, first.post, account, new Date())).data as string;
    let refused: string | undefined;
    setPublishDepsForTests({
      adapters: adapter(async () => {
        refused = (await editor.client.rpc("cancel_scheduled_post", { scheduled: racing })).error?.message;
        return { status: "published", externalId: "x1", permalink: "https://example.test/x1" };
      }),
    });
    await run(racing);
    expect(refused).toBe("not_cancellable");
    expect((await row(racing)).status).toBe("published");
    // Reopening the post while it is going out is refused too.
    const second = await approvedPost(ws);
    const reopened = (await schedule(editor, second.post, account, new Date())).data as string;
    setPublishDepsForTests({
      adapters: adapter(async () => {
        refused = (await editor.client.rpc("reopen_post", { post: second.post })).error?.message;
        return { status: "published", externalId: "x2", permalink: "https://example.test/x2" };
      }),
    });
    await run(reopened);
    expect(refused).toBe("invalid_transition");

    // Cancelled before the run claimed it: nothing is sent.
    const third = await approvedPost(ws);
    const cancelled = (await schedule(editor, third.post, account, new Date())).data as string;
    const claimed = await job(cancelled);
    expect((await editor.client.rpc("cancel_scheduled_post", { scheduled: cancelled })).error).toBeNull();
    let called = false;
    setPublishDepsForTests({
      adapters: adapter(async () => {
        called = true;
        return { status: "published", externalId: "x3", permalink: "https://example.test/x3" };
      }),
    });
    await handlers.publish_post({ db, job: claimed });
    expect(called).toBe(false);
    expect((await row(cancelled)).status).toBe("cancelled");
  });

  it("waits for a time moved later while the job was already claimed", async () => {
    const ws = await team("Race move");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    const claimed = await job(scheduled);
    // The job was taken by a runner; the person then moves the post two hours on.
    await db.from("jobs").update({ status: "running" }).eq("id", claimed.id);
    const later = new Date(Date.now() + 2 * 3_600_000);
    expect((await editor.client.rpc("reschedule_post", { scheduled, publish_at: later.toISOString() })).error).toBeNull();
    const error = await handlers.publish_post({ db, job: claimed }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RetryLaterError);
    expect((error as RetryLaterError).retryAfterSeconds).toBeGreaterThan(7000);
    expect(await row(scheduled)).toMatchObject({ status: "scheduled", attempts: 0 });
  });

  it("refuses an owner's disconnect while a post is going out, and never brings back an account Meta removed meanwhile", async () => {
    const ws = await team("Race disconnect");
    const account = (await connect(owner, ws)).data!;
    await db.from("social_accounts").update({ expires_at: new Date(Date.now() + 60_000).toISOString() }).eq("id", account);
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    let called = false;
    let refused: string | undefined;
    setPublishDepsForTests({
      adapters: adapter(
        async () => {
          called = true;
          return { status: "published", externalId: "gone", permalink: "https://example.test/gone" };
        },
        async (current) => {
          refused = (await owner.client.rpc("disconnect_social_account", { account })).error?.message;
          // Meta's removal is not refused: it clears the account while the token is being renewed.
          await db.from("social_accounts").update({ status: "disconnected", access_token_enc: null, refresh_token_enc: null }).eq("id", account);
          return { ...current.tokens, accessToken: "renewed", expiresAt: new Date(Date.now() + 3_600_000) };
        },
      ),
    });
    await run(scheduled);
    expect(refused).toBe("account_busy");
    expect(called).toBe(false);
    expect(await row(scheduled)).toMatchObject({ status: "failed", error_code: "account_inactive" });
    const { data } = await db.from("social_accounts").select("status, access_token_enc, refresh_token_enc").eq("id", account).single();
    expect(data).toEqual({ status: "disconnected", access_token_enc: null, refresh_token_enc: null });
    // With nothing going out, the owner can disconnect again (it is already gone, so this changes nothing).
    expect((await owner.client.rpc("disconnect_social_account", { account })).error).toBeNull();
  });

  it("retries after an error nobody planned for, and never leaves a post stuck when the job gives up", async () => {
    const ws = await team("Unexpected");
    const account = (await connect(owner, ws)).data!;
    await db.from("social_accounts").update({ expires_at: new Date(Date.now() + 60_000).toISOString() }).eq("id", account);
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    setPublishDepsForTests({
      adapters: adapter(
        async () => ({ status: "published", externalId: "y", permalink: "https://example.test/y" }),
        async () => {
          throw new Error("Bluesky could not renew the session right now.");
        },
      ),
    });
    for (let attempt = 1; attempt <= 4; attempt++) {
      const error = await run(scheduled).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(RetryLaterError);
      expect(await row(scheduled)).toMatchObject({ status: "scheduled", attempts: attempt, error_code: "unexpected" });
    }
    await run(scheduled);
    expect(await row(scheduled)).toMatchObject({ status: "failed", attempts: 5, error_code: "unexpected" });
    expect(await postStatus(post)).toBe("failed");

    // Rows whose job stopped for good (a runner killed every time) are failed, or left for a person
    // when the final request may have gone out.
    const second = await approvedPost(ws);
    const waiting = (await schedule(editor, second.post, account, new Date())).data as string;
    const third = await approvedPost(ws);
    const sending = (await schedule(editor, third.post, account, new Date())).data as string;
    const past = new Date(Date.now() - 30 * 60_000).toISOString();
    await db.from("scheduled_posts").update({ scheduled_at: past }).in("id", [waiting, sending]);
    await db.from("scheduled_posts").update({ status: "publishing", provider_state: { finalSent: true } }).eq("id", sending);
    await db.from("jobs").update({ status: "failed" }).in("dedupe_key", [`publish_post:${waiting}`, `publish_post:${sending}`]);
    expect((await editor.client.rpc("give_up_stuck_publishes")).error?.code).toBe(DENIED);
    expect((await db.rpc("give_up_stuck_publishes")).error).toBeNull();
    expect(await row(waiting)).toMatchObject({ status: "failed", error_code: "stopped" });
    expect(await row(sending)).toMatchObject({ status: "needs_attention", error_code: "stopped" });
    expect(await postStatus(second.post)).toBe("failed");
    const { data: notes } = await editor.client.from("notifications").select("kind").eq("workspace_id", ws).in("kind", ["publish_failed", "needs_attention"]);
    expect(notes?.map((note) => note.kind).sort()).toEqual(["needs_attention", "publish_failed", "publish_failed"]);
  });

  it("stops for a person when the platform says the post may already be live, even before the final request", async () => {
    const ws = await team("Already live");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    // Instagram, retried after "needs attention", finds its container already published.
    setPublishDepsForTests({
      adapters: adapter(async () => ({ status: "failed", retryable: false, error: "Instagram reports this post as already published.", code: "needs_attention" })),
    });
    await run(scheduled);
    expect(await row(scheduled)).toMatchObject({ status: "needs_attention", error_code: "needs_attention" });
  });

  it("records a post that went out before its account was removed, from what the last run saved", async () => {
    const ws = await team("Removed after sending");
    const account = (await connect(owner, ws)).data!;
    const first = await approvedPost(ws);
    const proven = (await schedule(editor, first.post, account, new Date())).data as string;
    const second = await approvedPost(ws);
    const unproven = (await schedule(editor, second.post, account, new Date())).data as string;
    await db.from("scheduled_posts").update({ status: "publishing", provider_state: { finalSent: true, postId: "p5" }, attempts: 1 }).eq("id", proven);
    await db.from("scheduled_posts").update({ status: "publishing", provider_state: { finalSent: true }, attempts: 1 }).eq("id", unproven);
    // Meta removes the app while both are in flight (an owner's disconnect would be refused).
    await db.from("social_accounts").update({ status: "disconnected", access_token_enc: null, refresh_token_enc: null }).eq("id", account);
    let network = false;
    setPublishDepsForTests({
      fetch: (async () => {
        network = true;
        throw new Error("no network in this test");
      }) as typeof fetch,
    });
    await run(proven);
    await run(unproven);
    expect(await row(proven)).toMatchObject({ status: "published", permalink: expect.stringMatching(/\/p5$/) });
    expect(await row(unproven)).toMatchObject({ status: "needs_attention" });
    expect(network).toBe(false);
  });

  it("marks the account when Instagram says its sign-in or permission is gone", async () => {
    const ws = await team("Instagram auth");
    const account = (await connect(owner, ws)).data!;
    const { post } = await approvedPost(ws);
    const scheduled = (await schedule(editor, post, account, new Date())).data as string;
    setPublishDepsForTests({ adapters: adapter(async () => ({ status: "failed", retryable: false, error: "Error validating access token", code: "auth" })) });
    await run(scheduled);
    expect(await row(scheduled)).toMatchObject({ status: "failed", error_code: "reconnect" });
    expect((await db.from("social_accounts").select("status").eq("id", account).single()).data?.status).toBe("needs_reconnect");
  });
});

describe("token refresh", () => {
  it("renews tokens about to expire, and asks the owners to reconnect an account it cannot renew", async () => {
    const ws = await team("Refresh");
    const account = (await connect(owner, ws, "bluesky", "did:plc:refresh")).data!;
    const refreshJob = (payload: { account_id: string }) => ({ id: crypto.randomUUID(), workspace_id: ws, payload, attempts: 1 }) as unknown as Job;
    setPublishDepsForTests({
      adapters: adapter(
        async () => ({ status: "failed", retryable: false, error: "unused" }),
        async () => ({ accessToken: "new-access", refreshToken: "new-refresh", expiresAt: new Date(Date.now() + 60 * 86_400_000) }),
      ),
    });
    await handlers.refresh_token({ db, job: refreshJob({ account_id: account }) });
    const renewed = await db.from("social_accounts").select("access_token_enc, status").eq("id", account).single();
    expect(decrypt(renewed.data!.access_token_enc!)).toBe("new-access");

    setPublishDepsForTests({
      adapters: adapter(
        async () => ({ status: "failed", retryable: false, error: "unused" }),
        async () => {
          throw new ReconnectError("refresh token revoked");
        },
      ),
    });
    // Still valid for now: it keeps working, and the owners are told.
    await handlers.refresh_token({ db, job: refreshJob({ account_id: account }) });
    expect((await db.from("social_accounts").select("status").eq("id", account).single()).data?.status).toBe("active");
    // Once expired, it needs connecting again.
    await db.from("social_accounts").update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", account);
    await handlers.refresh_token({ db, job: refreshJob({ account_id: account }) });
    expect((await db.from("social_accounts").select("status").eq("id", account).single()).data?.status).toBe("needs_reconnect");
    const { data: notes } = await owner.client.from("notifications").select("kind").eq("workspace_id", ws).eq("kind", "account_needs_reconnect");
    expect(notes).toHaveLength(2);
    const { data: editors } = await editor.client.from("notifications").select("kind").eq("workspace_id", ws).eq("kind", "account_needs_reconnect");
    expect(editors).toEqual([]);
  });
});

describe("removing the app on Meta's side", () => {
  it("disconnects the matching Instagram account and cancels its queue; only the server may ask", async () => {
    const ws = await team("Meta revoke");
    const instagram = (await connect(owner, ws, "instagram", "17841400000000001")).data!;
    const other = (await connect(owner, ws, "instagram", "17841400000000002")).data!;
    expect((await owner.client.rpc("revoke_meta_accounts", { meta_user: "17841400000000001" })).error?.code).toBe(DENIED);
    expect((await db.rpc("revoke_meta_accounts", { meta_user: "not a number" })).data).toBe(0);
    expect((await db.rpc("revoke_meta_accounts", { meta_user: "17841400000000001" })).data).toBe(1);
    const { data } = await db.from("social_accounts").select("id, status, access_token_enc").in("id", [instagram, other]).order("external_id");
    expect(data).toEqual([
      { id: instagram, status: "disconnected", access_token_enc: null },
      { id: other, status: "active", access_token_enc: expect.stringMatching(/^v1\./) },
    ]);
  });

  it("matches Facebook Pages by the person who connected them, and Instagram by its token's user id", async () => {
    const ws = await team("Meta match");
    const connectWith = (provider: "facebook" | "instagram", external: string, meta: Record<string, string>) =>
      owner.client.rpc("connect_social_account", {
        ws,
        account_provider: provider,
        account_external_id: external,
        account_display_name: "Bakery",
        account_handle: null as unknown as string,
        access_enc: encrypt("token"),
        refresh_enc: null as unknown as string,
        access_expires: null as unknown as string,
        refresh_expires: null as unknown as string,
        account_scopes: [],
        account_meta: meta,
      });
    // Two Pages one person connected, as the Facebook adapter saves them.
    const pageA = (await connectWith("facebook", "111", { pageId: "111", userId: "9001" })).data!;
    const pageB = (await connectWith("facebook", "222", { pageId: "222", userId: "9001" })).data!;
    const instagram = (await connectWith("instagram", "17841400000000077", { igUserId: "17841400000000077", tokenUserId: "26000000000000077" })).data!;
    // A Page id is not a person: it matches nothing.
    expect((await db.rpc("revoke_meta_accounts", { meta_user: "111" })).data).toBe(0);
    expect((await db.rpc("revoke_meta_accounts", { meta_user: "9001" })).data).toBe(2);
    expect((await db.rpc("revoke_meta_accounts", { meta_user: "26000000000000077" })).data).toBe(1);
    const { data } = await db.from("social_accounts").select("id, status").in("id", [pageA, pageB, instagram]);
    expect(data?.every((entry) => entry.status === "disconnected")).toBe(true);
  });
});
