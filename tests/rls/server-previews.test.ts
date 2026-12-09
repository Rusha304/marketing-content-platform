import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ArtDirection } from "@/lib/design/art-schema";
import { cutoutKey } from "@/lib/design/cutout-key";
import { DESIGN_VERSION, type DesignDoc } from "@/lib/design/document";
import { PRESET_TEMPLATE, presetComposition } from "@/lib/design/layout/presets";
import { handlers } from "@/lib/jobs/handlers";
import { drawFrames, failServerDrawingForTests, postDrawing } from "@/lib/jobs/handlers/draw";
import { setPreviewModeForTests } from "@/lib/jobs/handlers/pipeline";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Posts drawn on the server: a designed post is drawn by the job runner
// (draw_post), uploaded where the campaign page would put it, and reviewed
// with its images at once, with no page open. When the server cannot draw
// it, the post waits for the page as before.

const db = serviceClient();
let owner: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("server-previews");
  ws = await createWorkspace(owner, "Server previews");
  // Both test projects skip previews; this suite draws them as production does.
  setPreviewModeForTests("server");
});
afterEach(() => failServerDrawingForTests(false));
afterAll(async () => {
  setPreviewModeForTests(null);
  await db.from("jobs").delete().eq("workspace_id", ws);
  await deleteCreatedUsers();
});

async function designingPost() {
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "Pizza Fridays", audience: "Locals", objective: "promotion", languages: ["en"], channels: ["instagram"], desired_action: "buy", status: "generating" })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const post = await db
    .from("post_variants")
    .insert({
      workspace_id: ws,
      campaign_id: campaign.data.id,
      channel: "instagram",
      language: "en",
      headline: "Two pizzas, one price",
      caption: "Every Friday in December, two pizzas for the price of one.",
      cta: "Order now",
      slides: [],
      review_state: "designing",
      checked_at: new Date().toISOString(),
      statements_checked_at: new Date().toISOString(),
      image_text: { headline: "Two pizzas, one price", subline: "Every Friday", cta: "Order now" },
    })
    .select("id")
    .single();
  if (post.error) throw post.error;
  return { campaign: campaign.data.id, post: post.data.id };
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

/** Runs the queued job with this key, as the runner would. */
async function runQueued(key: string) {
  const job = await db.from("jobs").update({ status: "running", locked_at: new Date().toISOString() }).eq("dedupe_key", key).eq("status", "queued").select("*").single();
  if (job.error) throw job.error;
  await handlers[job.data.type]({ db, job: job.data as Job });
  await db.from("jobs").update({ status: "done" }).eq("id", job.data.id);
  return job.data as Job;
}

const postRow = (id: string) => db.from("post_variants").select("review_state, preview_token, preview_claimed_until, review").eq("id", id).single();

describe("a designed post", () => {
  it("is drawn by the server and reviewed with its images, with no page open", async () => {
    const { campaign, post } = await designingPost();
    await run("design_post", { post_id: post, campaign_id: campaign });
    expect((await postRow(post)).data?.review_state).toBe("awaiting_preview");

    await runQueued(`draw_post:${post}`);
    const drawn = await postRow(post);
    expect(drawn.data).toMatchObject({ review_state: "reviewing", preview_claimed_until: null });
    const token = drawn.data!.preview_token!;
    expect(token).toBeTruthy();

    // Uploaded where the page uploads, one image per size the channel takes.
    const folder = `${ws}/${post}/${token}`;
    const listed = await db.storage.from("previews").list(folder);
    expect((listed.data ?? []).map((file) => file.name).sort()).toEqual(["0-1.91x1.jpg", "0-1x1.jpg", "0-4x5.jpg"]);

    // The review was queued with them, as the page's submit queues it.
    const review = await db.from("jobs").select("payload, status").eq("dedupe_key", `review_post:${post}`).single();
    expect(review.data?.status).toBe("queued");
    expect(review.data?.payload).toMatchObject({ post_id: post, campaign_id: campaign, preview: token });
    expect(((review.data?.payload as { ratios: string[] }).ratios ?? []).sort()).toEqual(["1.91:1", "1:1", "4:5"]);

    await runQueued(`review_post:${post}`);
    const reviewed = await postRow(post);
    expect(["passed", "fixing"]).toContain(reviewed.data?.review_state);
    expect((reviewed.data?.review as { images?: number }).images).toBe(3);
    // The review deletes its images once its verdict is saved.
    expect((await db.storage.from("previews").list(folder)).data ?? []).toEqual([]);
  });

  it("is left for the page, unclaimed, when the server cannot draw it", async () => {
    const { campaign, post } = await designingPost();
    await run("design_post", { post_id: post, campaign_id: campaign });
    failServerDrawingForTests(true);
    await runQueued(`draw_post:${post}`);
    const left = await postRow(post);
    expect(left.data).toMatchObject({ review_state: "awaiting_preview", preview_claimed_until: null });
    expect((await db.from("jobs").select("id").eq("dedupe_key", `review_post:${post}`)).data).toEqual([]);
    // An open page can draw it straight away.
    expect((await owner.client.rpc("claim_preview", { post })).data).toHaveLength(1);
  });

  it("waits while an open page holds it, then leaves it to that page", async () => {
    const { campaign, post } = await designingPost();
    await run("design_post", { post_id: post, campaign_id: campaign });
    expect((await owner.client.rpc("claim_preview", { post })).data).toHaveLength(1);
    await expect(runQueued(`draw_post:${post}`)).rejects.toThrow(/Waiting to draw/);
    expect((await postRow(post)).data?.review_state).toBe("awaiting_preview");
  });
});

/** A red product on a plain green studio backdrop, and its cutout: the same product on nothing. */
async function productShot(): Promise<{ photo: Buffer; cutout: Buffer }> {
  const width = 240;
  const height = 240;
  const photo = new Uint8Array(width * height * 4);
  const cutout = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const product = x >= 70 && x < 170 && y >= 40 && y < 200;
      photo.set(product ? [210, 20, 30, 255] : [0, 200, 0, 255], (y * width + x) * 4);
      cutout.set(product ? [210, 20, 30, 255] : [0, 0, 0, 0], (y * width + x) * 4);
    }
  }
  const png = (data: Uint8Array) => sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { photo: await png(photo), cutout: await png(cutout) };
}

/** How much of a drawn frame is the product's red, and how much the photo's green backdrop. */
async function shares(jpeg: Buffer): Promise<{ red: number; green: number }> {
  const { data, info } = await sharp(jpeg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let red = 0;
  let green = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
    if (r > 170 && g < 70 && b < 80) red += 1;
    if (g > 150 && r < 70 && b < 70) green += 1;
  }
  const total = data.length / info.channels;
  return { red: red / total, green: green / total };
}

/** A post with this product photo, designed in an ad layout for a product, waiting to be drawn. */
async function productPost(asset: string, preset: "cutout" | "split") {
  const { campaign, post } = await designingPost();
  await db.from("post_variants").update({ asset_id: asset, review_state: "awaiting_preview" }).eq("id", post);
  const art: ArtDirection = { mode: "brand", accent: "accent", fonts: "brand", decor: "minimal", seed: 3, mirror: false, photo: "natural", logo: "auto", background: null, extras: [] };
  const doc: DesignDoc = {
    version: DESIGN_VERSION,
    template: PRESET_TEMPLATE[preset],
    text: {},
    frames: {},
    art,
    layout: presetComposition(preset, { picture: true, product: true, headlineLength: 21 }),
  };
  const saved = await db
    .from("designs")
    .upsert({ workspace_id: ws, post_variant_id: post, scene: doc as never, template_key: PRESET_TEMPLATE[preset] }, { onConflict: "post_variant_id" });
  expect(saved.error).toBeNull();
  const row = (await db.from("post_variants").select("*").eq("id", post).single()).data!;
  return { campaign, post, row };
}

describe("a design with a product cutout", () => {
  it("is drawn on the server from the cutout, as the page draws it", async () => {
    const { photo, cutout } = await productShot();
    const asset = crypto.randomUUID();
    const photoPath = `${ws}/server-previews/${asset}.png`;
    const cutoutPath = `${ws}/cutouts/${asset}.png`;
    for (const [path, bytes] of [[photoPath, photo], [cutoutPath, cutout]] as const) {
      const put = await db.storage.from("assets").upload(path, bytes, { contentType: "image/png", upsert: true });
      expect(put.error).toBeNull();
    }
    const added = await db.from("assets").insert({ id: asset, workspace_id: ws, bucket: "assets", storage_path: photoPath, kind: "image", cutout_path: cutoutPath, tags: {} });
    expect(added.error).toBeNull();

    const { campaign, post, row } = await productPost(asset, "cutout");

    // The page's inputs: the photo has a cutout, so the layout draws it under cutoutKey(photo), and that image is loaded.
    const drawing = await postDrawing(db, row);
    expect(drawing.frames.map((frame) => frame.ratio).sort()).toEqual(["1.91:1", "1:1", "4:5"]);
    for (const frame of drawing.frames) {
      expect(frame.scene.layers.some((layer) => layer.type === "image" && layer.assetId === cutoutKey(asset))).toBe(true);
    }
    expect(Object.keys(drawing.images.photos)).toContain(cutoutKey(asset));

    // Drawn: the product shows, its green studio backdrop does not.
    const frames = await drawFrames(db, row);
    expect(frames).toHaveLength(3);
    for (const frame of frames) {
      const { red, green } = await shares(frame.bytes);
      expect(red).toBeGreaterThan(0.01);
      expect(green).toBeLessThan(0.001);
    }

    // The same post without a cutout is drawn from the photo, backdrop and all: the check above tells them apart.
    await db.from("assets").update({ cutout_path: null }).eq("id", asset);
    const plain = await postDrawing(db, row);
    expect(Object.keys(plain.images.photos)).not.toContain(cutoutKey(asset));
    const withBackdrop = await drawFrames(db, row);
    expect(Math.max(...(await Promise.all(withBackdrop.map(async (frame) => (await shares(frame.bytes)).green))))).toBeGreaterThan(0.01);

    // And the job hands it to review with its images, as for any post.
    await db.from("assets").update({ cutout_path: cutoutPath }).eq("id", asset);
    await run("draw_post", { post_id: post, campaign_id: campaign });
    expect((await postRow(post)).data?.review_state).toBe("reviewing");
    await db.storage.from("assets").remove([photoPath, cutoutPath]);
  });

  it("shows a whole product on its own backdrop colour, as the page does", async () => {
    const { photo } = await productShot();
    const asset = crypto.randomUUID();
    const photoPath = `${ws}/server-previews/${asset}.png`;
    expect((await db.storage.from("assets").upload(photoPath, photo, { contentType: "image/png", upsert: true })).error).toBeNull();
    const backdrop = "#1040e0";
    const added = await db.from("assets").insert({ id: asset, workspace_id: ws, bucket: "assets", storage_path: photoPath, kind: "image", tags: { backdrop } });
    expect(added.error).toBeNull();
    const { row } = await productPost(asset, "split");

    // The split layout's photo column is filled with the backdrop the shot was taken on (photoBackdrops), not a brand tint.
    const drawing = await postDrawing(db, row);
    const square = drawing.frames.find((frame) => frame.ratio === "1:1")!;
    const field = square.scene.layers.find((layer) => layer.id === "photo-backdrop");
    expect(field?.type === "shape" ? field.style.fill : null).toBe(backdrop);
    await db.storage.from("assets").remove([photoPath]);
  });
});
