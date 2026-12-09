import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { encodePng } from "@/lib/ai/brand";
import { composeScene } from "@/lib/design/compose";
import { renderOnServer } from "@/lib/design/server/render";
import { cutoutPng } from "@/lib/ingest/cutout";
import { readDesign, type DesignDoc } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
import { handlers } from "@/lib/jobs/handlers";
import { RetryLaterError } from "@/lib/jobs/errors";
import { setAiPostForTests } from "@/lib/jobs/handlers/ai-post";
import { postDrawing } from "@/lib/jobs/handlers/draw";
import { AI_POST_DESCRIPTION } from "@/lib/jobs/handlers/pipeline";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// The lead post made whole by the image model (offline here: a scene in the
// brand's colours), for the places of the art director's layout, drawn as
// editable layers on that plate, and taken by every other post of the
// campaign in its own words. When it cannot be made, or there is no time, the
// art director's design stays and the reason is kept.

const db = serviceClient();
let owner: TestUser;
let ws: string;
const PNG = readFileSync("tests/fixtures/photo.png");

beforeAll(async () => {
  setAiPostForTests(true);
  owner = await createUser("ai-post-owner");
  ws = await createWorkspace(owner, "AI-made posts");
  // A logo the image model is given, and the real one drawn on the plate.
  const path = `${ws}/${crypto.randomUUID()}/logo.png`;
  const uploaded = await db.storage.from("sources").upload(path, PNG, { contentType: "image/png" });
  if (uploaded.error) throw uploaded.error;
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "file", role: "asset_only", title: "logo.png", mime: "image/png", storage_path: path, status: "ready" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const asset = await db.from("assets").insert({ workspace_id: ws, source_id: source.data.id, bucket: "sources", storage_path: path, kind: "image", mime: "image/png" });
  if (asset.error) throw asset.error;
  const kit = await db.from("brand_kits").insert({ workspace_id: ws, colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, logo_source_id: source.data.id });
  if (kit.error) throw kit.error;
});
afterAll(async () => {
  setAiPostForTests(false);
  await db.from("jobs").delete().eq("workspace_id", ws);
  await deleteCreatedUsers();
});

const CHANNELS = ["instagram", "facebook"] as const;
const WORDS = {
  en: { headline: "Two pizzas, one price", subline: "Every Friday in December", cta: "Order now", badge: "2 for $20" },
  ko: { headline: "피자 두 판, 한 판 가격", subline: "12월 매주 금요일", cta: "주문하기", badge: "2판 2만원" },
};

async function campaignWith(headline?: string, photo?: string) {
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "Pizza Fridays", audience: "Locals", objective: "promotion", languages: ["en", "ko"], channels: [...CHANNELS], desired_action: "buy", status: "generating" })
    .select("*")
    .single();
  if (campaign.error) throw campaign.error;
  const rows = (["en", "ko"] as const).flatMap((language) =>
    CHANNELS.map((channel) => ({
      workspace_id: ws,
      campaign_id: campaign.data.id,
      channel,
      language,
      headline: WORDS[language].headline,
      caption: `${WORDS[language].subline}.`,
      cta: WORDS[language].cta,
      slides: [],
      review_state: "designing",
      checked_at: new Date().toISOString(),
      statements_checked_at: new Date().toISOString(),
      image_text: { ...WORDS[language], ...(headline && language === "en" ? { headline } : {}) },
      ...(photo ? { asset_id: photo } : {}),
    })),
  );
  const posts = await db.from("post_variants").insert(rows).select("id, channel, language");
  if (posts.error) throw posts.error;
  const lead = posts.data.find((post) => post.language === "en" && post.channel === "instagram")!;
  return { campaign: campaign.data.id, lead: lead.id, posts: posts.data, followers: posts.data.filter((post) => post.id !== lead.id) };
}

async function run(type: Job["type"], payload: Record<string, unknown>, deadline?: number) {
  const job = await db
    .from("jobs")
    .insert({ workspace_id: ws, type, payload: payload as never, status: "running", locked_at: new Date().toISOString(), attempts: 1 })
    .select("*")
    .single();
  if (job.error) throw job.error;
  await handlers[type]({ db, job: job.data as Job, ...(deadline ? { deadline } : {}) });
  await db.from("jobs").update({ status: "done" }).eq("id", job.data.id);
}

async function docOf(post: string): Promise<DesignDoc> {
  const { data, error } = await db.from("designs").select("scene, template_key").eq("post_variant_id", post).single();
  if (error) throw error;
  return readDesign(data.scene, data.template_key as never);
}

async function callsSince(since: string) {
  const { data, error } = await db.from("ai_calls").select("task, status").eq("workspace_id", ws).gte("created_at", since);
  if (error) throw error;
  return data;
}

function inputs(language: "en" | "ko"): DesignInputs {
  const words = WORDS[language];
  return {
    post: { format: "single", language, headline: words.headline, caption: words.subline, cta: words.cta, slides: [], assetId: null, imageText: { ...words } },
    badge: null,
    brand: { colors: { primary: "#d6336c", secondary: "#1c7ed6", accent: "#f59f00", background: "#fff9db", text: "#212529" }, fonts: DEFAULT_FONTS, hasLogo: true },
    placeholder: (field) => `[${field}]`,
  };
}

describe("a post the image model makes whole", () => {
  it("is the lead's design, made on scenes for the layout's places, and every other post takes it in its own words", async () => {
    const since = new Date().toISOString();
    const { campaign, lead, followers } = await campaignWith();
    await run("design_post", { post_id: lead, campaign_id: campaign });

    const doc = await docOf(lead);
    // The art director's design stays underneath, as the fallback a person can switch to.
    expect(doc.art).toBeDefined();
    expect(doc.layout).toBeDefined();
    expect(doc.aiPost?.tries).toBe(1);
    const frames = doc.aiPost!.frames;
    expect(Object.keys(frames).sort()).toEqual(["1.91:1", "1:1", "4:5"]);

    // Each plate is the post's own generated asset, never offered as a photo, and stored.
    const plates = Object.values(frames).map((frame) => frame!.plate);
    const assets = await db.from("assets").select("id, bucket, storage_path, tags, source_id").in("id", plates);
    expect(assets.data).toHaveLength(3);
    for (const asset of assets.data!) {
      expect(asset).toMatchObject({ bucket: "assets", source_id: null, tags: { role: "plate", generated: true, post: lead, campaign } });
      const file = await db.storage.from("assets").download(asset.storage_path);
      expect(file.error).toBeNull();
    }

    // A brief, three scenes in one request, judged once as finished posts; 4:5 cropped from the winner and
    // 1.91:1 made again from it (no product to blend here); nothing read or cleaned any more. Each call logged.
    const calls = await callsSince(since);
    const ok = (task: string) => calls.filter((call) => call.task === task && call.status === "ok").length;
    expect({ brief: ok("post_brief"), generate: ok("generate_post"), judge: ok("judge_post"), read: ok("read_post_layout"), clean: ok("clean_post") }).toEqual({
      brief: 1,
      generate: 2,
      judge: 1,
      read: 0,
      clean: 0,
    });
    expect(calls.filter((call) => call.task === "ai_post")).toEqual([]);

    // The places are the art director's layout's, at every size.
    const layoutScene = composeScene({ ...doc, aiPost: undefined, frames: {} }, inputs("en"), 0, "4:5");
    const headline = layoutScene.layers.find((layer) => layer.id === "headline")!;
    expect(frames["4:5"]!.headline.box.x).toBeCloseTo(headline.x, 3);
    expect(frames["4:5"]!.headline.box.width).toBeCloseTo(headline.width, 3);

    const leadRow = await db.from("post_variants").select("review_state, review").eq("id", lead).single();
    expect(leadRow.data?.review_state).toBe("reviewing");
    expect((leadRow.data?.review as { design?: string }).design).toBe(AI_POST_DESCRIPTION);

    // The server draws it for review as the page does: each size on its own plate.
    const full = await db.from("post_variants").select("*").eq("id", lead).single();
    const drawing = await postDrawing(db, full.data!);
    expect(drawing.frames.map((frame) => frame.ratio).sort()).toEqual(["1.91:1", "1:1", "4:5"]);
    for (const frame of drawing.frames) {
      const plate = frames[frame.ratio]!.plate;
      expect(frame.scene.layers[0], frame.ratio).toMatchObject({ type: "image", assetId: plate });
      expect(drawing.images.photos[plate], frame.ratio).toBeDefined();
    }

    // Every follower took the same plates and places, and draws its own words on them.
    for (const follower of followers) {
      const theirs = await docOf(follower.id);
      expect(theirs.aiPost, follower.id).toEqual(doc.aiPost);
    }
    const korean = followers.find((post) => post.language === "ko")!;
    const scene = composeScene(await docOf(korean.id), inputs("ko"), 0, "4:5");
    expect(scene.layers[0]).toMatchObject({ id: "background", type: "image", assetId: frames["4:5"]!.plate });
    const words = Object.fromEntries(scene.layers.flatMap((layer) => (layer.type === "text" ? [[layer.id, layer.text]] : [])));
    expect(words).toMatchObject({ headline: WORDS.ko.headline, subhead: WORDS.ko.subline, cta: WORDS.ko.cta, badge: WORDS.ko.badge });
    expect(scene.layers.find((layer) => layer.type === "logo")).toBeDefined();
  });

  it("places the real product, blended into each size's scene, from a library photo with a cutout", async () => {
    // A product shot on a plain backdrop, as a library photo with its cutout computed as ingest does.
    const shot = encodePng(400, 400, (x, y) => (x > 140 && x < 260 && y > 90 && y < 330 ? [30, 110, 70] : [246, 246, 244]));
    const cut = await cutoutPng(shot);
    expect(cut).not.toBeNull();
    const photoPath = `${ws}/library/${crypto.randomUUID()}.png`;
    const cutoutPath = `${ws}/cutouts/${crypto.randomUUID()}.png`;
    expect((await db.storage.from("assets").upload(photoPath, shot, { contentType: "image/png" })).error).toBeNull();
    expect((await db.storage.from("assets").upload(cutoutPath, cut!.png, { contentType: "image/png" })).error).toBeNull();
    const asset = await db
      .from("assets")
      .insert({ workspace_id: ws, bucket: "assets", storage_path: photoPath, kind: "image", mime: "image/png", description: "A green bottle.", cutout_path: cutoutPath, tags: { backdrop: cut!.backdrop } })
      .select("id")
      .single();
    if (asset.error) throw asset.error;

    const since = new Date().toISOString();
    const { campaign, lead } = await campaignWith(undefined, asset.data.id);
    await run("design_post", { post_id: lead, campaign_id: campaign });
    const calls = await callsSince(since);
    expect(calls.filter((call) => call.task === "ai_post")).toEqual([]);
    const doc = await docOf(lead);
    expect(Object.keys(doc.aiPost?.frames ?? {}).sort()).toEqual(["1.91:1", "1:1", "4:5"]);
    for (const frame of Object.values(doc.aiPost!.frames)) expect(frame!.product).toBeDefined();
    // Three scenes, each blended before they are judged once; then 1.91:1 (and 4:5 where the product's place moved off
    // the winner's) made again, and a blend for each other size (the lead's size keeps its winner's blend).
    const ok = (task: string) => calls.filter((call) => call.task === task && call.status === "ok").length;
    expect(ok("judge_post")).toBe(1);
    const timed = (await db.from("ai_calls").select("task, created_at").eq("workspace_id", ws).eq("status", "ok").gte("created_at", since)).data ?? [];
    const judgedAt = timed.find((call) => call.task === "judge_post")!.created_at;
    const images = timed.filter((call) => call.task === "generate_post");
    expect(images.filter((call) => call.created_at < judgedAt)).toHaveLength(1 + 3);
    expect(images.filter((call) => call.created_at > judgedAt).length).toBeGreaterThanOrEqual(3);
    expect(images.filter((call) => call.created_at > judgedAt).length).toBeLessThanOrEqual(4);

    // Drawn on the server as the review draws it: the plate, then the exact cutout on top.
    const full = await db.from("post_variants").select("*").eq("id", lead).single();
    const drawing = await postDrawing(db, full.data!);
    for (const frame of drawing.frames) {
      const photo = frame.scene.layers.find((layer) => layer.id === "photo");
      expect(photo, frame.ratio).toMatchObject({ type: "image", assetId: `${asset.data.id}:cutout` });
      const png = await renderOnServer(frame.scene, drawing.images, { type: "png" });
      expect(png.byteLength, frame.ratio).toBeGreaterThan(1000);
    }
  });

  it("is not made with AI_FINISHED_POSTS off: today's design, and no model asked for it", async () => {
    // As with AI_FINISHED_POSTS unset or 0, whatever this machine's .env.local says.
    setAiPostForTests(false);
    try {
      const since = new Date().toISOString();
      const { campaign, lead, followers } = await campaignWith();
      await run("design_post", { post_id: lead, campaign_id: campaign });
      const doc = await docOf(lead);
      expect(doc.art).toBeDefined();
      expect(doc.layout).toBeDefined();
      expect(doc.aiPost).toBeUndefined();
      const calls = await callsSince(since);
      expect(calls.filter((call) => ["post_brief", "generate_post", "judge_post", "read_post_layout", "clean_post"].includes(call.task))).toEqual([]);
      const leadRow = await db.from("post_variants").select("review_state, review").eq("id", lead).single();
      expect(leadRow.data?.review_state).toBe("reviewing");
      expect((leadRow.data?.review as { design?: string }).design).not.toBe(AI_POST_DESCRIPTION);
      for (const follower of followers) expect((await docOf(follower.id)).aiPost, follower.id).toBeUndefined();
    } finally {
      setAiPostForTests(true);
    }
  });

  it("keeps the art director's design when the words would not fit the image's places, or there is no time, and notes why", async () => {
    const since = new Date().toISOString();
    // Longer words are given more room now; only words no room could hold keep the art director's design.
    const long = Array.from({ length: 6 }, () => "Two hand-stretched wood-fired pizzas for the price of one every single Friday night all through December").join(" ");
    const { campaign, lead } = await campaignWith(long);
    await run("design_post", { post_id: lead, campaign_id: campaign });
    const doc = await docOf(lead);
    expect(doc.art).toBeDefined();
    expect(doc.aiPost).toBeUndefined();

    // A run without the time for the art director and the AI post after it: the lead waits for the next run's start,
    // rather than falling back for time.
    const short = await campaignWith();
    await expect(run("design_post", { post_id: short.lead, campaign_id: short.campaign }, Date.now() + 60_000)).rejects.toBeInstanceOf(RetryLaterError);
    const waiting = await db.from("post_variants").select("review_state").eq("id", short.lead).single();
    expect(waiting.data?.review_state).toBe("designing");
    // Why it fell back is kept with the AI calls (never shown to people).
    const { data: notes } = await db.from("ai_calls").select("task, model, status, error").eq("workspace_id", ws).eq("task", "ai_post").gte("created_at", since);
    expect(notes).toHaveLength(1);
    for (const note of notes!) expect(note).toMatchObject({ model: "fallback", status: "error", error: expect.any(String) });
  });

  it("is made once more for a review's redesign, then kept (never swapped for the art director's layout); a text fix keeps the plates", async () => {
    const { campaign, lead, followers } = await campaignWith();
    await run("design_post", { post_id: lead, campaign_id: campaign });
    const first = await docOf(lead);
    expect(first.aiPost?.tries).toBe(1);

    // The words are fixed: the design is untouched.
    const textIssue = { area: "copy", severity: "major", problem: "The subline is long.", fix: "rewrite_image_text", instruction: "Shorten it." };
    await db.from("post_variants").update({ review_state: "fixing", review_round: 1, review: { score: 5, issues: [textIssue] } }).eq("id", lead);
    await run("polish_post", { post_id: lead, campaign_id: campaign });
    expect((await docOf(lead)).aiPost).toEqual(first.aiPost);

    const redesign = { area: "layout", severity: "major", problem: "The product is too small.", fix: "redesign", instruction: "Make the product larger." };
    await db.from("post_variants").update({ review_state: "fixing", review_round: 1, review: { score: 5, issues: [redesign] } }).eq("id", lead);
    await run("polish_post", { post_id: lead, campaign_id: campaign });
    const second = await docOf(lead);
    expect(second.aiPost?.tries).toBe(2);
    const plates = Object.values(second.aiPost!.frames).map((frame) => frame!.plate);
    expect(plates.some((plate) => Object.values(first.aiPost!.frames).some((frame) => frame!.plate === plate))).toBe(false);
    for (const follower of followers) expect((await docOf(follower.id)).aiPost, follower.id).toEqual(second.aiPost);

    await db.from("post_variants").update({ review_state: "fixing", review_round: 2, review: { score: 5, issues: [redesign] } }).eq("id", lead);
    await run("polish_post", { post_id: lead, campaign_id: campaign });
    const third = await docOf(lead);
    expect(third.aiPost).toEqual(second.aiPost);
    expect(third.art).toBeDefined();
    for (const follower of followers) expect((await docOf(follower.id)).aiPost, follower.id).toEqual(second.aiPost);

    // Plates nothing draws any more are swept; none an approved version froze, nor one still drawn.
    const unused = await db.rpc("unused_backgrounds", { older_than: "-1 hour", max_rows: 500 });
    expect(unused.error).toBeNull();
    const swept = new Set((unused.data ?? []).map((row) => row.id));
    for (const plate of Object.values(first.aiPost!.frames)) expect(swept.has(plate!.plate)).toBe(true);
    for (const plate of Object.values(second.aiPost!.frames)) expect(swept.has(plate!.plate)).toBe(false);
  });

  it("lets a person save the design with its own plates, never another workspace's", async () => {
    const { campaign, lead } = await campaignWith();
    await run("design_post", { post_id: lead, campaign_id: campaign });
    await db.from("post_variants").update({ review_state: "passed" }).eq("id", lead);
    const stored = await db.from("designs").select("scene, revision").eq("post_variant_id", lead).single();
    const doc = stored.data!.scene as DesignDoc;
    const kept = await owner.client.rpc("save_design", { post: lead, design: { ...doc, text: { "0:headline": "Pizza night" } } as never, base_revision: stored.data!.revision });
    expect(kept.error).toBeNull();
    // Still drawn: the sweep leaves its plates alone.
    const unused = await db.rpc("unused_backgrounds", { older_than: "-1 hour", max_rows: 500 });
    const plates = Object.values(doc.aiPost!.frames).map((frame) => frame!.plate);
    expect((unused.data ?? []).some((row) => plates.includes(row.id))).toBe(false);

    const foreign = { ...doc, aiPost: { ...doc.aiPost!, frames: { ...doc.aiPost!.frames, "1:1": { ...doc.aiPost!.frames["1:1"]!, plate: crypto.randomUUID() } } } };
    const refused = await owner.client.rpc("save_design", { post: lead, design: foreign as never, base_revision: kept.data! });
    expect(refused.error?.message).toContain("invalid_design");
  });
});
