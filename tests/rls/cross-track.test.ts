import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { createCampaign, drain, factSource } from "./insights-helpers";

// Where one milestone's work meets another's: what the cross-track review
// found, kept fixed.

const db = serviceClient();
let owner: TestUser;
let editor: TestUser;
let ws: string;
let source: string;

beforeAll(async () => {
  [owner, editor] = await Promise.all([createUser("cross-owner"), createUser("cross-editor")]);
  ws = await createWorkspace(owner, "Cross-track");
  await addMember(owner, ws, editor, "editor");
  source = await factSource(ws);
});
afterAll(deleteCreatedUsers);

async function written(extra: Record<string, unknown> = {}) {
  const campaign = await createCampaign(owner, ws, [source], extra);
  await drain(ws);
  const { data } = await db.from("post_variants").select("*").eq("campaign_id", campaign).order("channel").order("language");
  return { campaign, posts: data ?? [] };
}

/** An editor's edit of the caption, then the check it queues. */
async function editCaption(post: { id: string; headline: string | null; cta: string | null; link: string | null; hashtags: string[] | null }, caption: string) {
  const { error } = await editor.client.rpc("edit_post", {
    post: post.id,
    new_headline: post.headline ?? "",
    new_caption: caption,
    new_cta: post.cta ?? "",
    new_link: post.link ?? "",
    new_hashtags: post.hashtags ?? [],
    new_slides: [],
  });
  if (error) throw error;
  await drain(ws);
}

describe("signals that approval rules read (M11) under fact gating (M13)", () => {
  it("count a price repeated as a bare number even while the price waits for a person", async () => {
    const { posts } = await written();
    const post = posts[0]!;
    // $39 is a price fact; prices wait for a person, so it is not cleared for writing.
    expect((await db.from("facts").select("needs_person").eq("source_id", source).eq("attribute", "price").single()).data?.needs_person).toBe(true);
    await editCaption(post, "The starter plan is now only 39 a month.");
    expect((await db.from("post_variants").select("signals, checked_at").eq("id", post.id).single()).data).toMatchObject({ signals: ["price"] });
  });
});

describe("links the source checks block (M10) in a post's copy", () => {
  it("are flagged even when the campaign form backs them", async () => {
    const lookalike = "https://harb0r-bakery.com/book";
    const { posts } = await written({ campaign_link: "https://harbor-bakery.com/spring", campaign_message: `Book at ${lookalike}` });
    const post = posts[0]!;
    await editCaption(post, `Spring is here. Book at ${lookalike}`);
    const flags = (await db.from("flags").select("kind, field, status, detail").eq("post_variant_id", post.id).eq("status", "open")).data ?? [];
    const flag = flags.find((row) => row.field === lookalike);
    expect(flag).toMatchObject({ kind: "unverified_claim" });
    expect((flag!.detail as { blocked?: string[] }).blocked).toContain("lookalike");
    // The business's own link is fine.
    expect(flags.find((row) => row.field === "https://harbor-bakery.com/spring")).toBeUndefined();
  });
});

describe("writing a campaign's posts again (M13) after one went out (M7)", () => {
  it("is refused, so the published record and its analytics stay", async () => {
    const { campaign, posts } = await written();
    const post = posts[0]!;
    const version = (
      await db
        .from("post_versions")
        .insert({ workspace_id: ws, post_variant_id: post.id, version: 1, snapshot: {}, content_hash: "b".repeat(64) })
        .select("id")
        .single()
    ).data!.id;
    const account = (
      await db
        .from("social_accounts")
        .insert({ workspace_id: ws, provider: "bluesky", external_id: `did:plc:${crypto.randomUUID()}`, display_name: "Studio", handle: "studio.example.test", status: "active", meta: { mock: true }, scopes: [], connected_by: owner.id })
        .select("id")
        .single()
    ).data!.id;
    const scheduled = await db.from("scheduled_posts").insert({
      workspace_id: ws,
      post_variant_id: post.id,
      post_version_id: version,
      social_account_id: account,
      scheduled_at: new Date().toISOString(),
      idempotency_key: crypto.randomUUID(),
      status: "cancelled",
      external_post_id: "at://did:plc:x/app.bsky.feed.post/1",
    });
    expect(scheduled.error).toBeNull();
    // The post is a draft again (as after Reopen), yet it went out once.
    expect((await db.from("post_variants").select("status").eq("id", post.id).single()).data?.status).toBe("draft");
    expect((await editor.client.rpc("write_campaign_again", { campaign })).error?.message).toBe("post_published");
    expect((await db.from("post_variants").select("id").eq("id", post.id)).data).toHaveLength(1);
  });
});

describe("content-type approval rules (M18) and labels people choose (M15)", () => {
  it("still apply when the campaign asked for that type, though the editor relabels and the classifier disagrees", async () => {
    const reviewer = await createUser("cross-reviewer");
    await addMember(owner, ws, reviewer, "reviewer");
    await owner.client.rpc("save_approval_rule", {
      ws,
      rule: null as never,
      rule_name: "Promotional posts need an owner",
      rule_enabled: true,
      conditions: { content_types: ["promotional"] },
      roles: ["owner"],
    });
    const { posts } = await written({ campaign_content_type: "promotional" });
    const post = posts[0]!;
    // The classifier read the copy as informative; the editor agrees with it.
    await db.from("post_variants").update({ classified_type: "informative" }).eq("id", post.id);
    expect((await editor.client.rpc("set_post_content_type", { post: post.id, new_type: "informative" })).error).toBeNull();
    // Details the sources leave out are supplied as a person would; then it goes for review.
    await db.from("flags").update({ status: "resolved", resolved_at: new Date().toISOString() }).eq("post_variant_id", post.id).eq("status", "open");
    expect((await editor.client.rpc("transition_post", { post: post.id, to_status: "in_review" })).error).toBeNull();
    expect((await reviewer.client.rpc("transition_post", { post: post.id, to_status: "approved" })).data).toMatchObject({ ok: false, denied: "rule_requires_owner" });
    await owner.client.rpc("delete_approval_rule", { ws, rule: ((await db.from("approval_rules").select("id").eq("workspace_id", ws).single()).data!.id) });
  });
});
