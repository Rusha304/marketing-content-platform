import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handlers } from "@/lib/jobs/handlers";
import { PermanentJobError } from "@/lib/jobs/errors";
import { settle, type Job } from "@/lib/jobs/runner";
import { lookKey, type Composition } from "@/lib/design/layout/schema";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// One look per campaign: every post shows the lead's design at its own size,
// a follower is never designed on its own (its design problems go to the
// lead), a lead designed again hands its design on to every post, and a
// person can adjust the whole campaign's look at once.

const db = serviceClient();
let owner: TestUser;
let reviewer: TestUser;
let outsider: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("look-owner");
  reviewer = await createUser("look-reviewer");
  outsider = await createUser("look-outsider");
  ws = await createWorkspace(owner, "Campaign look");
  await addMember(owner, ws, reviewer, "reviewer");
});
afterAll(async () => {
  // Its jobs would otherwise wait in the shared local queue for other suites to claim.
  await db.from("jobs").delete().eq("workspace_id", ws);
  await deleteCreatedUsers();
});

const CHANNELS = ["instagram", "facebook", "linkedin"] as const;

/** A campaign whose posts are all designed: the lead by the (offline) art director, the others with its design. */
async function designedCampaign() {
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "Pizza Fridays", audience: "Locals", objective: "promotion", languages: ["en", "hi"], channels: [...CHANNELS], desired_action: "buy", status: "generating" })
    .select("*")
    .single();
  if (campaign.error) throw campaign.error;
  const rows = ["en", "hi"].flatMap((language) =>
    CHANNELS.map((channel) => ({
      workspace_id: ws,
      campaign_id: campaign.data.id,
      channel,
      language,
      headline: "Two pizzas, one price",
      caption: "Every Friday in December, two pizzas for the price of one.",
      cta: "Order now",
      slides: [],
      review_state: "designing",
      checked_at: new Date().toISOString(),
      statements_checked_at: new Date().toISOString(),
      image_text: { headline: "Two pizzas, one price", subline: "Every Friday", cta: "Order now" },
    })),
  );
  const posts = await db.from("post_variants").insert(rows).select("id, channel, language");
  if (posts.error) throw posts.error;
  const lead = posts.data.find((post) => post.language === "en" && post.channel === "instagram")!;
  const followers = posts.data.filter((post) => post.id !== lead.id);
  await run("design_post", { post_id: lead.id, campaign_id: campaign.data.id });
  return { campaign: campaign.data.id, lead: lead.id, followers: followers.map((post) => post.id), all: posts.data.map((post) => post.id) };
}

async function run(type: Job["type"], payload: Record<string, unknown>) {
  const job = await db
    .from("jobs")
    .insert({ workspace_id: ws, type, payload: payload as never, status: "running", locked_at: new Date().toISOString(), attempts: 1 })
    .select("*")
    .single();
  if (job.error) throw job.error;
  await handlers[type]({ db, job: job.data as Job });
  await db.from("jobs").update({ status: "done" }).eq("id", job.data.id);
}

async function designsOf(ids: string[]) {
  const { data, error } = await db.from("designs").select("post_variant_id, scene").in("post_variant_id", ids);
  if (error) throw error;
  return new Map(data.map((design) => [design.post_variant_id, design.scene as { art?: unknown; layout?: unknown; template?: string; logoScale?: number }]));
}

const look = (scene: { art?: unknown; layout?: unknown; template?: string; logoScale?: number } | undefined) =>
  JSON.stringify({ art: scene?.art, layout: scene?.layout, template: scene?.template, logoScale: scene?.logoScale ?? null });

async function settleAll(campaign: string, state = "passed") {
  await db.from("post_variants").update({ review_state: state, busy: false }).eq("campaign_id", campaign);
  await db.from("campaigns").update({ status: "ready", stage: "ready" }).eq("id", campaign);
}

describe("one design for every post", () => {
  it("is the lead's, in every channel and language", async () => {
    const { lead, all } = await designedCampaign();
    const designs = await designsOf(all);
    expect(designs.size).toBe(all.length);
    for (const id of all) expect(look(designs.get(id)), id).toBe(look(designs.get(lead)));
  });

  it("is never replaced on a follower: its design problems go to the lead, which hands its new design to every post", async () => {
    const { campaign, lead, followers, all } = await designedCampaign();
    await settleAll(campaign);
    await db.from("campaigns").update({ status: "generating" }).eq("id", campaign);
    const before = await designsOf(all);
    const follower = followers[0]!;
    const issue = { area: "layout", severity: "major", problem: "The badge collides with the background split.", fix: "redesign", instruction: "Move the badge." };
    await db.from("post_variants").update({ review_state: "fixing", review_round: 1, review: { score: 5, issues: [issue] } }).eq("id", follower);

    await run("polish_post", { post_id: follower, campaign_id: campaign });
    const afterFollower = await designsOf(all);
    // The follower kept the campaign's design, and the lead took the problem.
    expect(look(afterFollower.get(follower))).toBe(look(before.get(lead)));
    const leadRow = await db.from("post_variants").select("review_state, review_round, review").eq("id", lead).single();
    expect(leadRow.data?.review_state).toBe("fixing");
    expect(leadRow.data?.review_round).toBe(1);
    expect(JSON.stringify(leadRow.data?.review)).toContain("background split");

    // The lead is designed again, and every post takes its new design and goes back to review.
    await run("polish_post", { post_id: lead, campaign_id: campaign });
    const afterLead = await designsOf(all);
    for (const id of all) expect(look(afterLead.get(id)), id).toBe(look(afterLead.get(lead)));
    const states = await db.from("post_variants").select("id, review_state").eq("campaign_id", campaign);
    for (const row of states.data ?? []) expect(["awaiting_preview", "reviewing"], row.id).toContain(row.review_state);
  });

  it("keeps its language's headline and graphic words on a follower that rewrites its own words", async () => {
    const { campaign, lead } = await designedCampaign();
    await settleAll(campaign);
    await db.from("campaigns").update({ status: "generating" }).eq("id", campaign);
    const follower = (await db.from("post_variants").select("id, caption").eq("campaign_id", campaign).eq("language", "en").eq("channel", "facebook").single()).data!;
    const issue = { area: "copy", severity: "major", problem: "The caption buries the offer.", fix: "rewrite_copy", instruction: "Lead with the offer." };
    await db.from("post_variants").update({ review_state: "fixing", review_round: 1, review: { score: 5, issues: [issue] } }).eq("id", follower.id);

    await run("polish_post", { post_id: follower.id, campaign_id: campaign });
    const rows = await db.from("post_variants").select("id, headline, image_text, caption, review_state").in("id", [lead, follower.id]);
    const first = rows.data?.find((row) => row.id === lead);
    const rewritten = rows.data?.find((row) => row.id === follower.id);
    // Its own words were rewritten, and it went back to review…
    expect(rewritten?.caption).not.toBe(follower.caption);
    expect(["awaiting_preview", "reviewing"]).toContain(rewritten?.review_state);
    // …showing the same headline and graphic words as every other channel.
    expect(rewritten?.headline).toBe(first?.headline);
    expect(rewritten?.image_text).toEqual(first?.image_text);
  });

  it("is not pushed apart by the workspace's variety memory", async () => {
    const { campaign, lead, all } = await designedCampaign();
    await settleAll(campaign);
    await db.from("campaigns").update({ status: "generating" }).eq("id", campaign);
    // A redesign of the lead whose followers already hold its design keeps one look across the campaign.
    await db.from("post_variants").update({ review_state: "fixing", review_round: 1, review: { issues: [{ area: "layout", severity: "major", problem: "Crowded.", fix: "redesign" }] } }).eq("id", lead);
    await run("polish_post", { post_id: lead, campaign_id: campaign });
    const designs = await designsOf(all);
    for (const id of all) expect(look(designs.get(id)), id).toBe(look(designs.get(lead)));
  });
});

describe("adjust_campaign_look", () => {
  it("is for owners and editors, with a known choice, on a finished campaign", async () => {
    const { campaign } = await designedCampaign();
    // Still running: busy.
    expect((await owner.client.rpc("adjust_campaign_look", { campaign, choice: "bigger_logo" })).error?.message).toBe("campaign_busy");
    await settleAll(campaign);
    expect((await outsider.client.rpc("adjust_campaign_look", { campaign, choice: "bigger_logo" })).error?.message).toBe("not_allowed");
    expect((await reviewer.client.rpc("adjust_campaign_look", { campaign, choice: "bigger_logo" })).error?.message).toBe("not_allowed");
    const invalid = await owner.client.rpc("adjust_campaign_look", { campaign, choice: "make_it_pop" });
    expect(invalid.error?.message).toBe("invalid_choice");
    expect(invalid.error?.code).toBe("22023");
    await db.from("campaigns").update({ status: "needs_model" }).eq("id", campaign);
    const busy = await owner.client.rpc("adjust_campaign_look", { campaign, choice: "shorter" });
    expect(busy.error?.message).toBe("campaign_busy");
    expect(busy.error?.code).toBe("P0001");
    expect((await owner.client.rpc("adjust_campaign_look", { campaign: crypto.randomUUID(), choice: "shorter" })).error?.message).toBe("not_allowed");
  });

  it("makes the logo bigger on every post, keeping the design, and shows the campaign running until they are reviewed", async () => {
    const { campaign, lead, all } = await designedCampaign();
    await settleAll(campaign);
    const before = await designsOf(all);
    expect((await owner.client.rpc("adjust_campaign_look", { campaign, choice: "bigger_logo" })).error).toBeNull();
    const running = await db.from("campaigns").select("status, stage, adjusting").eq("id", campaign).single();
    expect(running.data).toMatchObject({ status: "generating", stage: "designing", adjusting: "bigger_logo" });
    const queued = await db.from("jobs").select("payload").eq("dedupe_key", `adjust_campaign_look:${campaign}`).single();
    expect(queued.data?.payload).toEqual({ campaign_id: campaign, choice: "bigger_logo" });
    // A person waits for the posts meanwhile.
    expect((await db.from("post_variants").select("review_state").eq("id", lead).single()).data?.review_state).toBe("designing");

    await run("adjust_campaign_look", { campaign_id: campaign, choice: "bigger_logo" });
    const after = await designsOf(all);
    for (const id of all) {
      expect(after.get(id)?.logoScale, id).toBe(1.3);
      expect(JSON.stringify(after.get(id)?.layout), id).toBe(JSON.stringify(before.get(lead)?.layout));
    }
    const states = await db.from("post_variants").select("review_state").eq("campaign_id", campaign);
    for (const row of states.data ?? []) expect(["awaiting_preview", "reviewing"]).toContain(row.review_state);
  });

  it("rewrites every post's words, sharing each language's headline, and gives up without failing the campaign", async () => {
    const { campaign, all } = await designedCampaign();
    await settleAll(campaign);
    expect((await owner.client.rpc("adjust_campaign_look", { campaign, choice: "shorter" })).error).toBeNull();
    expect((await db.from("post_variants").select("id").eq("campaign_id", campaign).eq("busy", true)).data).toHaveLength(all.length);
    // Each run rewrites one post and queues the next.
    for (let i = 0; i < all.length; i++) await run("adjust_campaign_look", { campaign_id: campaign, choice: "shorter" });
    const posts = await db.from("post_variants").select("language, headline, busy, review_state").eq("campaign_id", campaign);
    for (const post of posts.data ?? []) {
      expect(post.busy).toBe(false);
      expect(["awaiting_preview", "reviewing"]).toContain(post.review_state);
    }
    for (const language of ["en", "hi"]) {
      const headlines = new Set((posts.data ?? []).filter((post) => post.language === language).map((post) => post.headline));
      expect(headlines.size, language).toBe(1);
    }
  });

  it("lays every post out in another arrangement, keeping its photo, and keeps the campaign's pick", async () => {
    const { campaign, lead, all } = await designedCampaign();
    await settleAll(campaign);
    const options = [{ angle: "Two for one" }, { angle: "Friday nights" }];
    const released = new Date().toISOString();
    await db.from("campaigns").update({ options, chosen_option: 1, written_released_at: released, pause_after_writing: true }).eq("id", campaign);
    const before = await designsOf(all);
    const photo = (await db.from("post_variants").select("asset_id").eq("id", lead).single()).data?.asset_id;

    expect((await owner.client.rpc("adjust_campaign_look", { campaign, choice: "another_layout" })).error).toBeNull();
    // Running again does not throw away what the campaign was written from.
    const kept = await db.from("campaigns").select("options, chosen_option, written_released_at, pause_after_writing").eq("id", campaign).single();
    expect(kept.data?.options).toEqual(options);
    expect(kept.data?.chosen_option).toBe(1);
    expect(Date.parse(kept.data!.written_released_at!)).toBe(Date.parse(released));
    expect(kept.data?.pause_after_writing).toBe(true);

    await run("adjust_campaign_look", { campaign_id: campaign, choice: "another_layout" });
    const after = await designsOf(all);
    const oldLayout = before.get(lead)?.layout as Composition | undefined;
    const newLayout = after.get(lead)?.layout as Composition | undefined;
    if (oldLayout && newLayout) expect(lookKey(newLayout)).not.toBe(lookKey(oldLayout));
    for (const id of all) expect(look(after.get(id)), id).toBe(look(after.get(lead)));
    // Every post shows the lead's picture: the photo it had, or (with none) the illustration made for the new layout.
    const photos = await db.from("post_variants").select("id, asset_id, channel, language, review_state, layout_key").eq("campaign_id", campaign);
    const leadPhoto = photos.data?.find((row) => row.id === lead)?.asset_id;
    if (photo) expect(leadPhoto).toBe(photo);
    for (const row of photos.data ?? []) expect(row.asset_id, JSON.stringify(photos.data)).toBe(leadPhoto);
  });

  it("that gives up returns the campaign to ready, never failed, with its posts as they were", async () => {
    const { campaign } = await designedCampaign();
    await settleAll(campaign);
    expect((await owner.client.rpc("adjust_campaign_look", { campaign, choice: "more_playful" })).error).toBeNull();
    const job = await db.from("jobs").select("*").eq("dedupe_key", `adjust_campaign_look:${campaign}`).single();
    await db.from("jobs").update({ status: "running", locked_at: new Date().toISOString(), attempts: 5 }).eq("id", job.data!.id);
    await settle(db, { ...(job.data as Job), status: "running", attempts: 5 }, new PermanentJobError("No model", "failed"), { done: 0, retried: 0, failed: 0, waiting: 0 });
    const after = await db.from("campaigns").select("status, adjusting").eq("id", campaign).single();
    expect(after.data).toEqual({ status: "ready", adjusting: null });
    expect((await db.from("post_variants").select("id").eq("campaign_id", campaign).eq("busy", true)).data).toHaveLength(0);

    // A step that crashed on its last attempt (claim_jobs fails its campaign) does not fail it either.
    expect((await owner.client.rpc("adjust_campaign_look", { campaign, choice: "shorter" })).error).toBeNull();
    await db.from("campaigns").update({ status: "failed" }).eq("id", campaign);
    const guarded = await db.from("campaigns").select("status, adjusting").eq("id", campaign).single();
    expect(guarded.data).toEqual({ status: "ready", adjusting: null });
    expect((await db.from("post_variants").select("id").eq("campaign_id", campaign).eq("busy", true)).data).toHaveLength(0);
  });

  it("of the design that crashes on its last attempt sends every post back to review with the design it had", async () => {
    for (const choice of ["bigger_logo", "another_layout"] as const) {
      const { campaign, all } = await designedCampaign();
      await settleAll(campaign);
      const before = await designsOf(all);
      expect((await owner.client.rpc("adjust_campaign_look", { campaign, choice })).error).toBeNull();
      // claim_jobs fails the campaign of a job that crashed on its last attempt, before it designed anything.
      await db.from("campaigns").update({ status: "failed" }).eq("id", campaign);
      const after = await db.from("campaigns").select("status, adjusting").eq("id", campaign).single();
      expect(after.data, choice).toEqual({ status: "ready", adjusting: null });
      // Nothing is left waiting for a design, which housekeeping would make anew.
      const posts = await db.from("post_variants").select("id, review_state, preview_token, preview_claimed_until").eq("campaign_id", campaign);
      expect(posts.data, choice).toHaveLength(all.length);
      for (const post of posts.data ?? []) expect(post, choice).toMatchObject({ review_state: "awaiting_preview", preview_token: null, preview_claimed_until: null });
      const kept = await designsOf(all);
      for (const id of all) expect(look(kept.get(id)), `${choice} ${id}`).toBe(look(before.get(id)));
    }
  });
});
