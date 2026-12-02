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
  const version = (await owner.client.rpc("transition_post", { post: id, to_status: "approved" })).data as string;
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

  it("never posts twice: a run that died after sending stops for a person to check, one that died before resumes", async () => {
    const ws = await team("Crash");
    const account = (await connect(owner, ws)).data!;
    const first = await approvedPost(ws);
    const sent = (await schedule(editor, first.post, account, new Date())).data as string;
    // The run checkpointed "final call sent" and then the process died.
    await db.from("scheduled_posts").update({ status: "publishing", provider_state: { finalSent: true }, attempts: 1 }).eq("id", sent);
    let called = false;
    setPublishDepsForTests({
      adapters: adapter(async () => {
        called = true;
        return { status: "published", externalId: "dup", permalink: "https://example.test/dup" } satisfies PublishResult;
      }),
    });
    await run(sent);
    expect(called).toBe(false);
    expect(await row(sent)).toMatchObject({ status: "needs_attention", error_code: "needs_attention" });
    const { data: notes } = await editor.client.from("notifications").select("kind").eq("workspace_id", ws).eq("kind", "needs_attention");
    expect(notes).toHaveLength(1);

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
    // After checking the account, a person can try a "needs attention" post again from scratch.
    expect((await editor.client.rpc("retry_scheduled_post", { scheduled: sent })).error).toBeNull();
    expect(await row(sent)).toMatchObject({ status: "scheduled", provider_state: {} });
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
});
