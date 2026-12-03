import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Review and approval: who may move a post where, what approval records, and
// who sees comments, notifications and exported images. Jobs these tests
// queue are marked done at once, so no job runner touches the posts.

const DENIED = "42501";
const db = serviceClient();

let owner: TestUser;
let editor: TestUser;
let reviewer: TestUser;
let solo: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  [owner, editor, reviewer, solo, stranger] = await Promise.all([
    createUser("review-owner"),
    createUser("review-editor"),
    createUser("review-reviewer"),
    createUser("review-solo"),
    createUser("review-stranger"),
  ]);
});
afterAll(deleteCreatedUsers);

async function team(name: string) {
  const ws = await createWorkspace(owner, name);
  await addMember(owner, ws, editor, "editor");
  await addMember(owner, ws, reviewer, "reviewer");
  return ws;
}

/** A ready campaign with one checked post per channel given. */
async function posts(ws: string, channels: ("instagram" | "facebook" | "bluesky")[] = ["instagram"]) {
  const campaign = await db
    .from("campaigns")
    .insert({
      workspace_id: ws,
      name: "Review",
      audience: "Everyone",
      objective: "promotion",
      languages: ["en"],
      channels,
      desired_action: "learn_more",
      status: "ready",
    })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const inserted = await db
    .from("post_variants")
    .insert(
      channels.map((channel) => ({
        workspace_id: ws,
        campaign_id: campaign.data.id,
        channel,
        language: "en",
        headline: "Spring sale",
        caption: "Everything on sale.",
        cta: "Shop",
        slides: [],
        checked_at: new Date().toISOString(),
      })),
    )
    .select("id");
  if (inserted.error) throw inserted.error;
  return { campaign: campaign.data.id, ids: inserted.data.map((row) => row.id) };
}

const move = (user: TestUser, post: string, to: string) => user.client.rpc("transition_post", { post, to_status: to as never });
/** A member's refused step comes back as a result (so the refusal stays logged), not an error. */
const deniedFor = (result: { data: unknown; error: unknown }) => (result.error ? "error" : ((result.data as { denied?: string } | null)?.denied ?? null));
const versionOf = (result: { data: unknown }) => (result.data as { version_id: string }).version_id;
const status = async (post: string) => (await db.from("post_variants").select("status").eq("id", post).single()).data?.status;
async function quiet(ws: string) {
  await db.from("jobs").update({ status: "done" }).eq("workspace_id", ws).eq("status", "queued");
}
async function notified(user: TestUser, ws: string) {
  const { data } = await user.client.from("notifications").select("kind, actor_id").eq("workspace_id", ws).order("created_at");
  return data ?? [];
}

describe("submitting for review", () => {
  it("is for owners and editors, once the copy is checked, and tells the approvers", async () => {
    const ws = await team("Submit");
    const { ids } = await posts(ws, ["instagram", "facebook", "bluesky"]);
    const [post, unchecked, busy] = ids as [string, string, string];
    expect(deniedFor(await move(reviewer, post, "in_review"))).toBe("role_cannot_submit");
    expect((await move(stranger, post, "in_review")).error?.code).toBe(DENIED);
    await db.from("post_variants").update({ checked_at: null }).eq("id", unchecked);
    expect((await move(editor, unchecked, "in_review")).error?.message).toBe("not_checked");
    await db.from("post_variants").update({ busy: true }).eq("id", busy);
    expect((await move(editor, busy, "in_review")).error?.message).toBe("post_busy");

    expect((await move(editor, post, "in_review")).error).toBeNull();
    const { data } = await db.from("post_variants").select("status, submitted_by").eq("id", post).single();
    expect(data).toEqual({ status: "in_review", submitted_by: editor.id });
    expect(await notified(owner, ws)).toEqual([{ kind: "review_requested", actor_id: editor.id }]);
    expect(await notified(reviewer, ws)).toEqual([{ kind: "review_requested", actor_id: editor.id }]);
    expect(await notified(editor, ws)).toEqual([]);
    // Only drafts and posts sent back can be submitted.
    expect((await move(editor, post, "in_review")).error?.message).toBe("invalid_transition");
  });
});

describe("approving", () => {
  it("is refused while a flag is open, and never to whoever submitted the post", async () => {
    const ws = await team("Approve");
    const { campaign, ids } = await posts(ws, ["instagram", "facebook"]);
    const [post, own] = ids as [string, string];
    await move(editor, post, "in_review");
    const { data: flag } = await db
      .from("flags")
      .insert({ workspace_id: ws, campaign_id: campaign, post_variant_id: post, kind: "missing_fact", field: "promo_end_date" })
      .select("id")
      .single();
    expect((await move(reviewer, post, "approved")).error?.message).toBe("open_flags");
    expect(await status(post)).toBe("in_review");
    await db.from("flags").update({ status: "resolved" }).eq("id", flag!.id);
    expect(deniedFor(await move(editor, post, "approved"))).toBe("role_cannot_approve");
    expect(deniedFor(await move(editor, post, "approved"))).toBe("role_cannot_approve");

    // The owner submits a post of their own: someone else must approve it.
    await move(owner, own, "in_review");
    expect(deniedFor(await move(owner, own, "approved"))).toBe("own_post");
    expect((await move(reviewer, own, "approved")).error).toBeNull();
    expect(await status(own)).toBe("approved");
  });

  it("writes a version with the copy, design and brand look, and a hash of it", async () => {
    const ws = await team("Version");
    const { ids } = await posts(ws);
    const post = ids[0]!;
    await move(editor, post, "in_review");
    const approved = await move(reviewer, post, "approved");
    expect(approved.error).toBeNull();
    const versionId = versionOf(approved);
    const { data: row } = await db.from("post_variants").select("status, approved_version_id, approved_by").eq("id", post).single();
    expect(row).toEqual({ status: "approved", approved_version_id: versionId, approved_by: reviewer.id });
    const { data: version } = await editor.client.from("post_versions").select("version, snapshot, content_hash, created_by").eq("id", versionId).single();
    expect(version).toMatchObject({ version: 1, created_by: reviewer.id });
    expect(version?.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(version?.snapshot).toMatchObject({
      post: { id: post, channel: "instagram", headline: "Spring sale", caption: "Everything on sale.", cta: "Shop" },
      design: { version: 1, template: "announcement" },
      brand: expect.objectContaining({ logo: null }),
    });
    expect(await notified(editor, ws)).toEqual([{ kind: "approved", actor_id: reviewer.id }]);
    const { data: audit } = await db.from("audit_log").select("action, actor_id").eq("entity_id", post);
    expect(audit).toEqual([{ action: "post.approved", actor_id: reviewer.id }]);
  });

  it("is direct for a workspace's only member", async () => {
    const ws = await createWorkspace(solo, "Solo");
    const { ids } = await posts(ws);
    expect((await move(solo, ids[0]!, "approved")).error).toBeNull();
    expect(await status(ids[0]!)).toBe("approved");
  });
});

describe("changes and new versions", () => {
  it("go back to the submitter, and an approved post reopened makes a new version on its next approval", async () => {
    const ws = await team("Changes");
    const { ids } = await posts(ws);
    const post = ids[0]!;
    await move(editor, post, "in_review");
    expect(deniedFor(await move(editor, post, "changes_requested"))).toBe("role_cannot_review");
    expect((await move(reviewer, post, "changes_requested")).error).toBeNull();
    expect(await status(post)).toBe("changes_requested");
    expect((await notified(editor, ws)).map((n) => n.kind)).toEqual(["changes_requested"]);

    expect((await move(editor, post, "in_review")).error).toBeNull();
    const first = versionOf(await move(reviewer, post, "approved"));
    // An approved post is locked until it is reopened.
    expect((await editor.client.rpc("edit_post", { post, new_headline: "x", new_caption: "", new_cta: "", new_link: "", new_hashtags: [], new_slides: [] })).error?.message).toBe("post_locked");
    expect((await reviewer.client.rpc("reopen_post", { post })).error?.code).toBe(DENIED);
    expect((await editor.client.rpc("reopen_post", { post })).error).toBeNull();
    expect(await status(post)).toBe("draft");

    await move(editor, post, "in_review");
    const second = versionOf(await move(reviewer, post, "approved"));
    expect(second).not.toBe(first);
    const { data: versions } = await db.from("post_versions").select("id, version").eq("post_variant_id", post).order("version");
    expect(versions).toEqual([
      { id: first, version: 1 },
      { id: second, version: 2 },
    ]);
  });

  it("can be taken back from review", async () => {
    const ws = await team("Withdraw");
    const { ids } = await posts(ws);
    await move(editor, ids[0]!, "in_review");
    expect(deniedFor(await move(reviewer, ids[0]!, "draft"))).toBe("role_cannot_submit");
    expect((await move(editor, ids[0]!, "draft")).error).toBeNull();
    expect(await status(ids[0]!)).toBe("draft");
    // Nobody moves a post to publishing states by hand.
    expect((await move(owner, ids[0]!, "published")).error?.message).toBe("invalid_transition");
  });
});

describe("editing copy", () => {
  const edit = (user: TestUser, post: string, extra: Record<string, unknown> = {}) =>
    user.client.rpc("edit_post", {
      post,
      new_headline: "Summer sale",
      new_caption: "Everything 20% off.",
      new_cta: "Shop now",
      new_link: "https://example.test/summer",
      new_hashtags: ["summer", "sale"],
      new_slides: [],
      ...extra,
    } as never);

  it("is checked again from scratch, keeping statements and checked claims", async () => {
    const ws = await team("Edit");
    const { campaign, ids } = await posts(ws);
    const post = ids[0]!;
    await db.from("flags").insert([
      { workspace_id: ws, campaign_id: campaign, post_variant_id: post, kind: "unverified_claim", field: "$45", detail: { kind: "amount" } },
      { workspace_id: ws, campaign_id: campaign, post_variant_id: post, kind: "unverified_claim", field: "Best in town", detail: { kind: "statement" } },
      { workspace_id: ws, campaign_id: campaign, post_variant_id: post, kind: "over_limit", field: "text", detail: {} },
    ]);
    expect((await edit(reviewer, post)).error?.code).toBe(DENIED);
    expect((await edit(editor, post)).error).toBeNull();
    const { data } = await db.from("post_variants").select("headline, link, hashtags, checked_at, shortened").eq("id", post).single();
    expect(data).toEqual({ headline: "Summer sale", link: "https://example.test/summer", hashtags: ["summer", "sale"], checked_at: null, shortened: true });
    const { data: flags } = await db.from("flags").select("field").eq("post_variant_id", post);
    expect(flags).toEqual([{ field: "Best in town" }]);
    const { data: jobs } = await db.from("jobs").select("type").eq("workspace_id", ws).eq("status", "queued").order("type");
    expect(jobs?.map((job) => job.type)).toEqual(["check_post", "verify_claims"]);
    await quiet(ws);
  });

  it("refuses copy the app could not have sent", async () => {
    const ws = await team("Edit shape");
    const { ids } = await posts(ws);
    for (const bad of [
      { new_headline: "x".repeat(301) },
      { new_link: "javascript:alert(1)" },
      { new_hashtags: ["has space"] },
      { new_hashtags: ["#doubled"] },
      { new_slides: [{ headline: 5 }] },
      { new_slides: [{ headline: "ok", extra: "no" }] },
      { new_slides: {} },
    ]) {
      expect((await edit(editor, ids[0]!, bad)).error?.message, JSON.stringify(bad)).toBe("invalid_post");
    }
    await quiet(ws);
  });
});

describe("comments", () => {
  it("are open to every member, and reach whoever submitted and everyone in the thread", async () => {
    const ws = await team("Comments");
    const { ids } = await posts(ws);
    const post = ids[0]!;
    await move(editor, post, "in_review");
    await db.from("notifications").delete().eq("workspace_id", ws);
    expect((await stranger.client.rpc("add_review_comment", { post, comment_body: "Hi" })).error?.code).toBe(DENIED);
    expect((await reviewer.client.rpc("add_review_comment", { post, comment_body: "  " })).error?.message).toBe("invalid_comment");
    const first = await reviewer.client.rpc("add_review_comment", { post, comment_body: "The date reads oddly." });
    expect(first.error).toBeNull();
    expect((await notified(editor, ws)).map((n) => n.kind)).toEqual(["comment"]);
    await owner.client.rpc("add_review_comment", { post, comment_body: "Agreed." });
    // The reviewer is in the thread now, so the owner's reply reaches them too.
    expect((await notified(reviewer, ws)).map((n) => n.kind)).toEqual(["comment"]);
    expect((await notified(owner, ws)).map((n) => n.kind)).toEqual([]);

    const { data: thread } = await editor.client.from("review_comments").select("id, body, author_id").eq("post_variant_id", post).order("created_at");
    expect(thread?.map((c) => c.body)).toEqual(["The date reads oddly.", "Agreed."]);
    const ownersComment = thread![1]!.id;
    expect((await reviewer.client.rpc("resolve_review_comment", { comment: ownersComment, done: true })).error?.code).toBe(DENIED);
    expect((await editor.client.rpc("resolve_review_comment", { comment: ownersComment, done: true })).error).toBeNull();
    expect((await reviewer.client.rpc("resolve_review_comment", { comment: first.data as string, done: true })).error).toBeNull();
    const { data: resolved } = await db.from("review_comments").select("resolved, resolved_by").eq("post_variant_id", post).order("created_at");
    expect(resolved).toEqual([
      { resolved: true, resolved_by: reviewer.id },
      { resolved: true, resolved_by: editor.id },
    ]);
  });
});

describe("notifications", () => {
  it("are each person's own, and can be marked read", async () => {
    const ws = await team("Notifications");
    const { ids } = await posts(ws);
    await move(editor, ids[0]!, "in_review");
    expect(await notified(stranger, ws)).toEqual([]);
    const { data: mine } = await reviewer.client.from("notifications").select("id, read_at").eq("workspace_id", ws);
    expect(mine).toHaveLength(1);
    expect(mine![0]!.read_at).toBeNull();
    expect((await reviewer.client.rpc("mark_notifications_read", { ws, ids: null as unknown as string[] })).error).toBeNull();
    const { data: after } = await reviewer.client.from("notifications").select("read_at").eq("workspace_id", ws);
    expect(after![0]!.read_at).not.toBeNull();
    // The owner's stays unread.
    const { data: owners } = await owner.client.from("notifications").select("read_at").eq("workspace_id", ws);
    expect(owners![0]!.read_at).toBeNull();
    expect((await owner.client.from("notifications").update({ read_at: null }).eq("workspace_id", ws).select("id")).error?.code).toBe(DENIED);
  });

  it("can be emailed to members only", async () => {
    const ws = await team("Emails");
    const { data } = await editor.client.rpc("member_emails", { ws, users: [owner.id, reviewer.id, stranger.id] });
    expect(data?.map((row) => row.user_id).sort()).toEqual([owner.id, reviewer.id].sort());
    const { data: none } = await stranger.client.rpc("member_emails", { ws, users: [owner.id] });
    expect(none).toEqual([]);
  });
});

describe("versions and exported images", () => {
  it("are kept as approved: nobody changes a version, and images go only where its record will point", async () => {
    const ws = await team("Renders");
    const { ids } = await posts(ws);
    const post = ids[0]!;
    await move(editor, post, "in_review");
    const version = versionOf(await move(reviewer, post, "approved"));

    const write = await owner.client.from("post_versions").update({ content_hash: "0".repeat(64) }).eq("id", version).select("id");
    expect(write.error?.code).toBe(DENIED);
    expect((await owner.client.from("post_versions").delete().eq("id", version)).error?.code).toBe(DENIED);

    const image = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" });
    const path = `${ws}/${version}/0-4x5.jpg`;
    expect((await reviewer.client.rpc("record_render", { rendered_version: version, slide_number: 0, image_ratio: "4:5" })).error?.message).toBe("render_missing");
    expect((await stranger.client.storage.from("renders").upload(path, image, { contentType: "image/jpeg" })).error).not.toBeNull();
    expect((await reviewer.client.storage.from("renders").upload(`${ws}/${version}/0-2x3.jpg`, image, { contentType: "image/jpeg" })).error).not.toBeNull();
    expect((await reviewer.client.storage.from("renders").upload(path, image, { contentType: "image/jpeg" })).error).toBeNull();
    expect((await reviewer.client.rpc("record_render", { rendered_version: version, slide_number: 0, image_ratio: "4:5" })).error).toBeNull();
    const { data: rendered } = await editor.client.from("rendered_assets").select("channel, slide_index, ratio, width, height, storage_path").eq("post_version_id", version);
    expect(rendered).toEqual([{ channel: "instagram", slide_index: 0, ratio: "4:5", width: 1080, height: 1350, storage_path: path }]);
    expect((await stranger.client.from("rendered_assets").select("id").eq("post_version_id", version)).data).toEqual([]);

    // Once the post is reopened, that version takes no more images.
    await editor.client.rpc("reopen_post", { post });
    expect((await reviewer.client.storage.from("renders").upload(`${ws}/${version}/0-1x1.jpg`, image, { contentType: "image/jpeg" })).error).not.toBeNull();
  });
});
