import {
  blendProduct,
  generateScene,
  judgePostImages,
  pickBest,
  recomposeScene,
  writePostBrief,
  type CreativeBrief,
  type PostWords,
  type SceneBrief,
  type SceneMap,
} from "@/lib/ai/post-image";
import { azureImageCost } from "@/lib/ai/azure";
import { configuredChain, dailyBudgetUsd, imageCostEstimate, spentTodayUsd, type RouterDeps } from "@/lib/ai/router";
import type { EffectiveLook } from "@/lib/brand/look";
import type { CampaignRow } from "@/lib/campaigns/context";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import type { ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";
import { buildAiPost, contactShadow, coverCrop, fitProblem, frameFromScene, overlapShare } from "@/lib/design/ai-post";
import { AiPost, type AiBox, type AiFrame, type AiText } from "@/lib/design/ai-post-schema";
import { contrastRatio, mix } from "@/lib/design/color";
import { cutoutKey } from "@/lib/design/cutout-key";
import { keepDesignRules } from "@/lib/design/layout/rules";
import { RATIO_KEYS, RATIOS, type Layer, type Ratio, type Scene } from "@/lib/design/scene";
import type { TemplateContent, TemplateLook } from "@/lib/design/template-kit";
import { brandFont } from "@/lib/design/fonts";
import { env } from "@/lib/env";
import { imageDimensions } from "@/lib/ingest/image";

/**
 * The campaign's lead post made as a finished, photographic design behind
 * AI_FINISHED_POSTS=1, kept as layers a person can edit (DesignDoc.aiPost):
 *
 *   1. layout first: the art director's composed layout, built at every size
 *      with the post's own words, gives the place of the headline, the
 *      subline, the button, the badge, the logo and the product (every layout
 *      rule already holds there);
 *   2. the image model makes three photographic scenes for that layout from
 *      the art director's brief: no words, logos or product in them, calm
 *      where the words go, a natural surface where the product will stand;
 *   3. each scene is drawn as the whole post on the server (the real product,
 *      the words, the logo and the button on it) and the reviewer scores those
 *      finished posts side by side; the best is kept if it is good enough;
 *   4. the winner is cropped to each other size when little would be lost,
 *      else made again for that size from itself;
 *   5. the real product is placed on each size's scene and the image model
 *      gives it a contact shadow and the scene's light (a code-drawn shadow
 *      when that fails); the exact product is drawn on top again;
 *   6. each text's ink is chosen from the picture under it, with a soft panel
 *      behind it where no ink would read.
 *
 * Any step that fails, runs out of time or budget gives up quietly: the art
 * director's design, saved before this starts, stays, and the reason is kept.
 */

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];

/** Lets tests switch the flow on (true) or off (false) whatever AI_FINISHED_POSTS says; null follows it. */
let forTests: boolean | null = null;
export function setAiPostForTests(on: boolean | null) {
  forTests = on;
}

/** Whether lead posts are made by the image model: switched on, and every model it needs is set up. */
export function aiPostEnabled(): boolean {
  if (!(forTests ?? env().AI_FINISHED_POSTS)) return false;
  if (env().AI_MOCK) return true;
  return (
    configuredChain("generate_post", "none").length > 0 &&
    configuredChain("judge_post", "image").length > 0 &&
    configuredChain("post_brief", "none").length > 0
  );
}

/**
 * The least of the run left to start: a brief, the options, their blends,
 * drawing and judging them, the other sizes and their blends side by side.
 * Each later stage checks again, so nothing is paid for that could not be
 * finished.
 */
export const AI_POST_MIN_MS = 180_000;
/** What the art director's own design takes before the AI post starts: a first design needs this and AI_POST_MIN_MS left. */
export const ART_DIRECTOR_MS = 45_000;
/** The brief's own cap, so a slow answer cannot eat the options' time. */
const BRIEF_MS = 25_000;
const OPTIONS_MIN_MS = 160_000;
/** The options' blends side by side, before they are judged: past this, an option is judged with a code-drawn shadow. */
const OPTION_BLEND_MS = 20_000;
const JUDGE_MIN_MS = 100_000;
const SIZES_MIN_MS = 65_000;
/** Enough for one blend of the product into its scene; with less, a code-drawn shadow. */
const BLEND_MIN_MS = 30_000;
/** Enough left of the options' blending time to start one. */
const MIN_OPTION_BLEND_MS = 10_000;
/** Enough for one more try at a size's scene. */
const RETRY_MIN_MS = 45_000;
/** Kept back from the run's deadline for storing the plates and saving the design. */
const SAVE_MS = 10_000;
/** A size keeps the winning scene cropped when at least this share of it shows; else the scene is made again for it. */
export const CROP_KEEPS = 0.75;
/** A size keeps the winner cropped only when its product box lies over the winner's by at least this share. */
export const CROP_PRODUCT_AGREES = 0.6;
/** Options made for a first design; a redesign from a reviewer's notes makes one, judged the same way. */
export const FIRST_OPTIONS = 3;
const MAX_STYLE_REFERENCES = 3;
/** A style reference larger than this is left out: a few large attachments could sink the request. */
const MAX_STYLE_BYTES = 3 * 1024 * 1024;
/** The images one finished post makes at most: three options and their blends, then two sizes made again and theirs. */
const POST_IMAGES = 10;
/** The text calls around them (the brief and the judge), with room to spare. */
const POST_TEXT_USD = 0.08;

/**
 * What a whole finished post may cost with the image model first in the
 * chain (about $0.48 with FLUX.2-pro on Azure, $1.42 with Nano Banana Pro):
 * with less of the day's budget left, nothing is paid for that could not be
 * finished.
 */
export function postCostUsd(): number {
  const first = configuredChain("generate_post", "none")[0];
  const perImage = !first ? 0 : first.provider === "azure" ? azureImageCost(first.model) : imageCostEstimate(first.model);
  return POST_IMAGES * perImage + POST_TEXT_USD;
}
const MAX_REFERENCE_BYTES = 8 * 1024 * 1024;
const MAX_PLATE_BYTES = 9 * 1024 * 1024;
const RASTER = new Set(["image/png", "image/jpeg", "image/webp"]);

export interface AiPostInput {
  campaign: Pick<CampaignRow, "id" | "workspace_id" | "channels">;
  lead: PostRow;
  /** The look the design is drawn in: the art direction's colours and fonts. */
  drawn: TemplateLook;
  look: Pick<EffectiveLook, "mood" | "imagery">;
  /** The photo the art director chose, or none. */
  photo: string | null;
  /** What the lead's first frame shows, then every other post's (each language's words must fit the same places). */
  contents: TemplateContent[];
  /** The post's visual idea. */
  idea: string;
  /** The lead's caption and creative idea, and what it states from the business's facts, for the brief. */
  caption: string;
  concept: { angle?: string; hook?: string; visual?: string } | null;
  facts: string[];
  /**
   * The art director's design for the lead at one size, drawn with the lead's
   * words (and its photo as a cutout when `cutout`), without any AI-made
   * post: the layout the scene is made for. Null when it cannot be drawn.
   */
  layoutAt: (ratio: Ratio, cutout: boolean) => Scene | null;
  /** Which time this is: 1 for the first design, 2 for a redesign. */
  tries: number;
  /** What a reviewer or a person asked to change. */
  notes: string[];
}

export type AiPostResult = { aiPost: AiPost } | { reason: string };

/**
 * Whether a lead's first design should wait for a run with the time for the
 * art director's design and the AI post after it, rather than fall back for
 * time: only when the AI post is made and this run cannot fit both.
 */
export function firstDesignWaits(deadline: number | undefined, now = Date.now()): boolean {
  return aiPostEnabled() && deadline !== undefined && deadline - now < AI_POST_MIN_MS + ART_DIRECTOR_MS;
}

/** The sizes the campaign's channels publish, the lead channel's first. */
export function sizesFor(channels: readonly string[], leadChannel: string): Ratio[] {
  const of = (channel: string) => CHANNEL_IMAGES[channel as keyof typeof CHANNEL_IMAGES]?.ratios ?? [];
  const all = new Set<Ratio>(channels.flatMap(of));
  const first = of(leadChannel)[0];
  const rest = RATIO_KEYS.filter((ratio) => all.has(ratio) && ratio !== first);
  return first ? [first, ...rest] : rest;
}

const present = (value: string | null | undefined) => typeof value === "string" && value.trim() !== "";

async function download(db: ServiceClient, bucket: string, path: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(bucket).download(path);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  return bytes.byteLength > 0 && bytes.byteLength <= MAX_REFERENCE_BYTES ? bytes : null;
}

interface ProductImage {
  bytes: Uint8Array;
  kind: "cutout" | "photo";
  /** What the photo shows, for the brief. */
  description: string | null;
}

/**
 * The business's product photo to work from: its cutout when there is one (a
 * clean product on transparency), else the photo. Null when there is no
 * product (no photo, or an illustration the app made); "unusable" when there
 * is one the image model cannot be given (too large, not a picture it
 * takes): the post would show no product, so the flow gives up.
 */
async function productImage(db: ServiceClient, workspaceId: string, assetId: string | null): Promise<ProductImage | null | "unusable"> {
  if (!assetId) return null;
  const { data } = await db.from("assets").select("kind, mime, bucket, storage_path, cutout_path, description, tags").eq("id", assetId).eq("workspace_id", workspaceId).maybeSingle();
  // An illustration the app made is no product: the image model pictures the idea itself.
  if (!data || data.kind !== "image" || (data.tags as { generated?: unknown } | null)?.generated === true) return null;
  if (data.cutout_path) {
    const bytes = await download(db, "assets", data.cutout_path);
    if (bytes) return { bytes, kind: "cutout", description: data.description };
  }
  const bytes = RASTER.has(data.mime ?? "") ? await download(db, data.bucket, data.storage_path) : null;
  return bytes ? { bytes, kind: "photo", description: data.description } : "unusable";
}

/**
 * Up to three pictures of the brand's own work (Library files marked as
 * style references), for the image model to match in style and quality.
 * None is fine: everything works without them.
 */
async function styleReferences(db: ServiceClient, workspaceId: string): Promise<Uint8Array[]> {
  const sources = await db.from("sources").select("id").eq("workspace_id", workspaceId).eq("role", "style_reference").eq("business", true).eq("status", "ready").limit(20);
  const ids = (sources.data ?? []).map((row) => row.id);
  if (ids.length === 0) return [];
  const assets = await db
    .from("assets")
    .select("bucket, storage_path, mime")
    .eq("workspace_id", workspaceId)
    .in("source_id", ids)
    .eq("kind", "image")
    .order("created_at")
    .limit(MAX_STYLE_REFERENCES * 2);
  const pictures: Uint8Array[] = [];
  for (const asset of assets.data ?? []) {
    if (pictures.length >= MAX_STYLE_REFERENCES || !RASTER.has(asset.mime ?? "")) continue;
    const bytes = await download(db, asset.bucket, asset.storage_path);
    if (bytes && bytes.byteLength <= MAX_STYLE_BYTES) pictures.push(bytes);
  }
  return pictures;
}

/** The brand's logo file (a picture or an SVG), drawn on the options the reviewer judges. */
async function logoImage(db: ServiceClient, workspaceId: string): Promise<Uint8Array | null> {
  const kit = await db.from("brand_kits").select("logo_source_id").eq("workspace_id", workspaceId).maybeSingle();
  const source = kit.data?.logo_source_id;
  if (!source) return null;
  const { data } = await db.from("assets").select("bucket, storage_path, mime").eq("source_id", source).eq("kind", "image").limit(1).maybeSingle();
  if (!data || !(RASTER.has(data.mime ?? "") || data.mime === "image/svg+xml")) return null;
  return download(db, data.bucket, data.storage_path);
}

const extensionOf = (mediaType: string) => (mediaType === "image/jpeg" ? "jpg" : mediaType === "image/webp" ? "webp" : "png");

/**
 * Keeps one plate as the post's own asset, beside its illustration: tagged so
 * it is never offered as a photo (lib/campaigns/context.ts) and swept once no
 * design or approved version draws it (unused_backgrounds). Made again, it
 * replaces the file in place.
 */
async function storePlate(db: ServiceClient, lead: PostRow, ratio: Ratio, tries: number, bytes: Uint8Array, mediaType: string): Promise<string> {
  const size = imageDimensions(bytes);
  const path = `${lead.workspace_id}/generated/${lead.campaign_id}/post-${lead.id}-plate-${tries}-${ratio.replace(/[:.]/g, "-")}.${extensionOf(mediaType)}`;
  const uploaded = await db.storage.from("assets").upload(path, bytes, { contentType: mediaType, upsert: true });
  if (uploaded.error) throw new Error(`Could not store the plate: ${uploaded.error.message}`);
  const saved = await db
    .from("assets")
    .upsert(
      {
        workspace_id: lead.workspace_id,
        source_id: null,
        bucket: "assets",
        storage_path: path,
        kind: "image",
        mime: mediaType,
        size_bytes: bytes.byteLength,
        width: size?.width ?? null,
        height: size?.height ?? null,
        description: `The picture of a post made by AI, without its words (${ratio}).`,
        tags: { role: "plate", generated: true, campaign: lead.campaign_id, post: lead.id, ratio },
      },
      { onConflict: "bucket,storage_path" },
    )
    .select("id")
    .single();
  if (saved.error) throw new Error(`Could not save the plate: ${saved.error.message}`);
  return saved.data.id;
}


/** The two shapes agree to within a hair: an edit that changed the framing would move every place. */
function sameShape(a: { width: number; height: number }, b: { width: number; height: number }): boolean {
  return Math.abs(a.width / a.height - b.width / b.height) <= 0.02 * (a.width / a.height);
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

const left = (deadline: number | undefined) => (deadline === undefined ? Number.POSITIVE_INFINITY : deadline - Date.now());

type Made = { bytes: Uint8Array; mediaType: string };

/** Stands in for a plate's asset id while it is only drawn (never stored). */
const DRAFT_PLATE = "00000000-0000-4000-8000-000000000000";
/** Scenes are drawn at the export's size (IMAGE_SIZES). */
const DRAW_SCALE = 2;
const NEAR_BLACK = "#141414";
const WHITE = "#ffffff";
const READABLE = 4.5;
const SCRIM_OPACITY = 0.85;
/** Above this greyscale spread (0–255) under the words, the picture is too busy for bare words whatever their ink. */
export const BUSY_STDEV = 38;

async function sharpOf() {
  return (await import("sharp")).default;
}

/** The scene cropped from its centre to the size's exact shape (as it is drawn, covering the canvas), as PNG. */
async function cropTo(bytes: Uint8Array, ratio: Ratio): Promise<Made> {
  const sharp = await sharpOf();
  const meta = await sharp(bytes).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!(width > 0 && height > 0)) throw new Error(`an unreadable scene at ${ratio}`);
  const crop = coverCrop({ width, height }, ratio);
  const area = { left: Math.round(crop.x * width), top: Math.round(crop.y * height), width: Math.max(1, Math.round(crop.width * width)), height: Math.max(1, Math.round(crop.height * height)) };
  const out = await sharp(bytes).extract(area).png().toBuffer();
  return { bytes: new Uint8Array(out), mediaType: "image/png" };
}

/** The share of an image's area that shows when it covers a canvas of `ratio`. */
export function cropKeeps(size: { width: number; height: number }, ratio: Ratio): number {
  const crop = coverCrop(size, ratio);
  return crop.width * crop.height;
}

type Box = { x: number; y: number; width: number; height: number };

/** A box on a canvas of `ratio`, in fractions of the winner image (of `size`) that covers it. */
function onWinner(box: Box, size: { width: number; height: number }, ratio: Ratio): Box {
  const crop = coverCrop(size, ratio);
  return { x: crop.x + box.x * crop.width, y: crop.y + box.y * crop.height, width: box.width * crop.width, height: box.height * crop.height };
}

/**
 * Whether the winner, cropped for `ratio`, still suits that size's layout:
 * little of it is lost, the size's product box lies over the winner's empty
 * product place (or neither has a product), and none of the size's words
 * fall on that place. Else the scene is made again for the size.
 */
export function cropSuits(size: { width: number; height: number }, master: { ratio: Ratio; frame: AiFrame }, target: { ratio: Ratio; frame: AiFrame }): boolean {
  if (cropKeeps(size, target.ratio) < CROP_KEEPS) return false;
  const made = master.frame.product ? onWinner(master.frame.product, size, master.ratio) : null;
  const wanted = target.frame.product ? onWinner(target.frame.product, size, target.ratio) : null;
  if (!made || !wanted) return !made && !wanted;
  if (overlapShare(made, wanted) < CROP_PRODUCT_AGREES) return false;
  return mapOf(target.frame).words.every((box) => overlapShare(onWinner(box, size, target.ratio), made) === 0);
}

/** The layout map the scene is made for, from one size's frame. */
function mapOf(frame: AiFrame): SceneMap {
  return {
    words: [frame.headline.box, frame.subline?.box, frame.button?.box, frame.badge?.box].filter((box): box is AiBox => box !== undefined),
    product: frame.product ?? null,
    logo: frame.logo ?? null,
  };
}

/**
 * What lies under `box` of the (exact-shape) plate: the mean colour of each
 * cell of a grid over it, and its texture (the spread of its greys, 0–255).
 */
export async function regionUnder(plate: Uint8Array, box: AiBox): Promise<{ cells: string[]; texture: number }> {
  const sharp = await sharpOf();
  const meta = await sharp(plate).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const left = Math.min(width - 1, Math.max(0, Math.floor(box.x * width)));
  const top = Math.min(height - 1, Math.max(0, Math.floor(box.y * height)));
  const area = { left, top, width: Math.max(1, Math.min(width - left, Math.round(box.width * width))), height: Math.max(1, Math.min(height - top, Math.round(box.height * height))) };
  const GRID = 6;
  const { data } = await sharp(plate).extract(area).removeAlpha().resize(GRID, GRID, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const cells: string[] = [];
  for (let i = 0; i + 2 < data.length; i += 3) cells.push(`#${[data[i]!, data[i + 1]!, data[i + 2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
  // The greys drawn small (stats() would read the whole plate, not this part of it).
  const grey = await sharp(plate).extract(area).removeAlpha().greyscale().resize(64, 64, { fit: "fill" }).raw().toBuffer();
  const pixels = grey.length;
  const mean = grey.reduce((sum, value) => sum + value, 0) / Math.max(1, pixels);
  const texture = Math.sqrt(grey.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, pixels));
  return { cells, texture };
}

/** How well `ink` reads over the cells: the contrast it keeps over all but the worst tenth of them. */
function readsOver(ink: string, cells: string[]): number {
  const ratios = cells.map((cell) => contrastRatio(ink, cell)).sort((a, b) => a - b);
  return ratios[Math.floor(ratios.length * 0.1)] ?? 0;
}

/**
 * The ink for words over this part of the picture: the brand's text colour
 * when it reads well, else near-black or white, whichever reads best; where
 * none reaches 4.5:1, or the part is busy (`texture`, its greys' spread, above
 * BUSY_STDEV), a soft panel in the page colour goes behind the words and the
 * ink is chosen against it.
 */
export function inkFor(cells: string[], brandText: string, page: string, texture = 0): { color: string; scrim?: { fill: string; opacity: number } } {
  const inks = [brandText, NEAR_BLACK, WHITE];
  const busy = texture > BUSY_STDEV;
  const scored = inks.map((ink) => ({ ink, score: readsOver(ink, cells) }));
  const brand = scored[0]!;
  if (!busy && brand.score >= READABLE * 1.2) return { color: brandText };
  const best = [...scored].sort((a, b) => b.score - a.score)[0]!;
  if (!busy && best.score >= READABLE) return { color: best.ink };
  const panelled = cells.map((cell) => mix(cell, page, SCRIM_OPACITY));
  const onPanel = inks.map((ink) => ({ ink, score: readsOver(ink, panelled) })).sort((a, b) => b.score - a.score)[0]!;
  return { color: onPanel.ink, scrim: { fill: page, opacity: SCRIM_OPACITY } };
}

/** Mean absolute difference (0–255) between two pictures outside `keep`, both drawn small: how much an edit changed the scene. */
async function changedOutside(a: Uint8Array, b: Uint8Array, keep: AiBox | undefined): Promise<number> {
  const sharp = await sharpOf();
  const N = 24;
  const small = async (bytes: Uint8Array) => (await sharp(bytes).removeAlpha().resize(N, N, { fit: "fill" }).raw().toBuffer());
  const [x, y] = await Promise.all([small(a), small(b)]);
  let sum = 0;
  let count = 0;
  for (let row = 0; row < N; row++) {
    for (let col = 0; col < N; col++) {
      const fx = (col + 0.5) / N;
      const fy = (row + 0.5) / N;
      // The product and a margin about it (its shadow and light) may change.
      if (keep && fx > keep.x - 0.05 && fx < keep.x + keep.width + 0.05 && fy > keep.y - 0.05 && fy < keep.y + keep.height + 0.08) continue;
      const i = (row * N + col) * 3;
      sum += Math.abs(x[i]! - y[i]!) + Math.abs(x[i + 1]! - y[i + 1]!) + Math.abs(x[i + 2]! - y[i + 2]!);
      count += 3;
    }
  }
  return count ? sum / count : 0;
}
/** More than this mean change outside the product is a different picture, not a blend. */
const MAX_BLEND_CHANGE = 28;

/** For a real run on a developer's machine only (AI_POST_DEBUG_DIR): the scenes and finished options as files. */
async function debugSave(name: string, images: Uint8Array[]) {
  const dir = process.env.AI_POST_DEBUG_DIR;
  if (!dir || process.env.VERCEL) return;
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(dir, { recursive: true });
  images.forEach((bytes, index) => writeFileSync(`${dir}/${name}-${index + 1}.${bytes[0] === 0xff ? "jpg" : "png"}`, bytes));
}

/**
 * Makes the lead post as a finished design at every size its campaign needs
 * and returns it rebuilt (DesignDoc.aiPost), or why not. Never throws: a
 * failure is a reason, and the art director's design stays.
 */

export async function makeAiPost(db: ServiceClient, input: AiPostInput, deps: Omit<RouterDeps, "db">, deadline: number | undefined): Promise<AiPostResult> {
  if (!aiPostEnabled()) return { reason: "not switched on or not set up" };
  if (left(deadline) < AI_POST_MIN_MS) return { reason: "too little time left in this run" };
  const [content, ...others] = input.contents;
  if (!content || !present(content.headline)) return { reason: "no headline to draw" };
  const all = [content, ...others];
  const words: PostWords = { headline: content.headline, subline: content.subhead, badge: content.badge, button: content.cta };
  const sizes = sizesFor(input.campaign.channels, input.lead.channel);
  const [master] = sizes;
  if (!master) return { reason: "no sizes to make" };
  const workspaceId = input.lead.workspace_id;
  const textDeps = { db, deadline, ...deps };
  const imageDeps = { db, deadline: deadline === undefined ? undefined : deadline - SAVE_MS, ...(deps.mockMode !== undefined ? { mockMode: deps.mockMode } : {}) };
  try {
    if (!(deps.mockMode ?? env().AI_MOCK) && dailyBudgetUsd() - (await spentTodayUsd(db, workspaceId)) < postCostUsd()) {
      return { reason: "too little of the day's AI budget left" };
    }
    const [product, logo, styles] = await Promise.all([
      productImage(db, workspaceId, input.photo),
      input.drawn.hasLogo ? logoImage(db, workspaceId) : null,
      input.tries === 1 ? styleReferences(db, workspaceId) : [],
    ]);
    if (product === "unusable") return { reason: "the product photo cannot be drawn" };
    // A product photo without a cutout cannot stand on a set: the art director's design shows the photo best.
    if (product && product.kind !== "cutout") return { reason: "the product photo has no cutout" };
    const cutout = product?.kind === "cutout";
    const drawnContent: TemplateContent = { ...content, photo: product ? input.photo : null, ...(cutout ? { photoCutout: true } : {}) };

    // 1. Layout first: every size's places from the art director's layout, checked against every language's words.
    const frames = new Map<Ratio, AiFrame>();
    for (const ratio of sizes) {
      const scene = input.layoutAt(ratio, cutout);
      if (!scene) return { reason: `the layout could not be drawn at ${ratio}` };
      const read = frameFromScene(scene, DRAFT_PLATE, input.drawn.colors.accent, product !== null);
      if ("reason" in read) return read;
      if (product && !read.frame.product) return { reason: `the layout shows no product at ${ratio}` };
      // A part the layout leaves out at this size (no room for the badge) is left out here too, as the art director's design does.
      const { frame } = read;
      for (const item of all) {
        const shown = { ...item, badge: frame.badge ? item.badge : null, subhead: frame.subline ? item.subhead : "", cta: frame.button ? item.cta : "" };
        const problem = fitProblem(frame, ratio, shown, input.drawn.hasLogo);
        if (problem) return { reason: problem };
      }
      frames.set(ratio, read.frame);
    }

    // 2. The art director's brief for the scene. Without one (no answer in time) the image model works from the idea alone.
    const fonts = { heading: brandFont(input.drawn.fonts.heading).family, body: brandFont(input.drawn.fonts.body).family };
    const creative: CreativeBrief | null = await writePostBrief(
      {
        workspaceId,
        words,
        caption: input.caption,
        concept: input.concept,
        facts: input.facts,
        colors: input.drawn.colors,
        fonts,
        mood: input.look.mood,
        imagery: input.look.imagery,
        product: product ? (product.description ?? "the business's product") : null,
        notes: input.notes,
      },
      { ...textDeps, deadline: Math.min(deadline ?? Number.POSITIVE_INFINITY, Date.now() + BRIEF_MS) },
    ).catch(() => null);
    const briefAt = (ratio: Ratio, styleCount: number): SceneBrief => ({
      workspaceId,
      ratio,
      colors: input.drawn.colors,
      mood: input.look.mood,
      imagery: input.look.imagery,
      idea: input.idea,
      creative,
      map: mapOf(frames.get(ratio)!),
      styles: styleCount,
      notes: input.notes,
      product: product ? (product.description ?? null) : null,
    });

    // 3. The scenes at the lead's first size, side by side.
    if (left(deadline) < OPTIONS_MIN_MS) return { reason: "too little time left for the options" };
    const wanted = input.tries === 1 ? FIRST_OPTIONS : 1;
    const options: Made[] = [];
    const take = (made: { images: Uint8Array[]; mediaType: string }) => {
      for (const bytes of made.images) if (bytes.byteLength > 0 && bytes.byteLength <= MAX_PLATE_BYTES && options.length < wanted) options.push({ bytes, mediaType: made.mediaType });
    };
    take(await generateScene(briefAt(master, styles.length), styles, imageDeps, wanted));
    if (options.length > 0 && options.length < wanted && left(deadline) >= JUDGE_MIN_MS + OPTION_BLEND_MS) {
      const more = await Promise.all(Array.from({ length: wanted - options.length }, () => generateScene(briefAt(master, styles.length), styles, imageDeps, 1)));
      for (const made of more) take(made);
    }
    if (options.length === 0) return { reason: `no scene at ${master}` };

    // The images the post draws: the product (its cutout or photo) and the logo, loaded once.
    const { decodeImage, renderOnServer } = await import("@/lib/design/server/render");
    const productKey = product && input.photo ? (cutout ? cutoutKey(input.photo) : input.photo) : null;
    const productDrawn = product ? await decodeImage(product.bytes) : null;
    const logoDrawn = logo ? await decodeImage(logo).catch(() => null) : null;
    // The options are judged as JPEG (several photographic PNGs could sink the reviewer's request); the blend works from a PNG.
    const drawPost = async (ratio: Ratio, plate: Uint8Array, frame: AiFrame, onlyPlate = false): Promise<Uint8Array> => {
      const built = buildAiPost({ ...frame, plate: DRAFT_PLATE }, ratio, input.drawn, drawnContent);
      const layers = built.layers.filter((layer): layer is Layer => layer !== null);
      const scene: Scene = keepDesignRules({ ratio, background: built.background, layers: onlyPlate ? layers.filter((layer) => layer.id === "background" || layer.id === "photo") : layers });
      const photos: Record<string, Awaited<ReturnType<typeof decodeImage>>> = { [DRAFT_PLATE]: await decodeImage(plate) };
      if (productKey && productDrawn) photos[productKey] = productDrawn;
      return new Uint8Array(await renderOnServer(scene, { photos, logo: logoDrawn }, onlyPlate ? { type: "png", pixelRatio: DRAW_SCALE } : { type: "jpeg", quality: 0.88, pixelRatio: DRAW_SCALE }));
    };

    // Each text's ink from the picture under it, a panel behind it where none reads or the picture is busy.
    const inked = async (plate: Made, text: AiText): Promise<AiText> => {
      try {
        const under = await regionUnder(plate.bytes, text.box);
        const ink = inkFor(under.cells, input.drawn.colors.text, input.drawn.colors.background, under.texture);
        return { ...text, color: ink.color, ...(ink.scrim ? { scrim: ink.scrim } : {}) };
      } catch {
        return text;
      }
    };
    const shadowFor = (ratio: Ratio, frame: AiFrame): AiBox | undefined => {
      if (!product || !frame.product || !cutout) return undefined;
      const size = imageDimensions(product.bytes);
      return contactShadow(frame.product, ratio, size ? size.width / size.height : 1);
    };
    /** The frame as the finished post draws it on this plate: its words inked from the plate, and the product's shadow when one may be drawn. */
    const finishedOn = async (ratio: Ratio, plate: Made, frame: AiFrame, shadow: AiBox | undefined): Promise<AiFrame> => {
      const headline = await inked(plate, frame.headline);
      const subline = frame.subline ? await inked(plate, frame.subline) : undefined;
      return { ...frame, headline, ...(subline ? { subline } : {}), ...(shadow ? { shadow } : {}) };
    };

    // The product made to sit in a scene; a code-drawn shadow when the model cannot, or there is no time (`by`, when sooner than the run's end).
    const blended = async (ratio: Ratio, plate: Made, frame: AiFrame, by?: number): Promise<{ plate: Made; shadow?: AiBox }> => {
      const shadow = shadowFor(ratio, frame);
      if (!shadow || !frame.product) return { plate };
      if (by === undefined ? left(deadline) < BLEND_MIN_MS : by - Date.now() < MIN_OPTION_BLEND_MS) return { plate, shadow };
      try {
        const composite = await drawPost(ratio, plate.bytes, frame, true);
        const made = await blendProduct({ workspaceId, ratio, image: composite }, by === undefined ? imageDeps : { ...imageDeps, deadline: Math.min(by, imageDeps.deadline ?? by) });
        const answer = made.images[0];
        const before = imageDimensions(composite);
        const after = answer ? imageDimensions(answer) : null;
        if (!answer || !before || !after || answer.byteLength > MAX_PLATE_BYTES || !sameShape(before, after)) return { plate, shadow };
        // Made at the model's own size: brought to the composite's exact pixels, so the product drawn on top again lines up.
        const exact = after.width === before.width && after.height === before.height;
        const sharp = exact ? null : await sharpOf();
        const bytes = sharp ? new Uint8Array(await sharp(answer).resize(before.width, before.height, { fit: "fill" }).png().toBuffer()) : answer;
        const mediaType = sharp ? "image/png" : made.mediaType;
        if ((await changedOutside(composite, bytes, frame.product)) > MAX_BLEND_CHANGE) return { plate, shadow };
        return { plate: { bytes, mediaType } };
      } catch {
        return { plate, shadow };
      }
    };

    // 4. Each option blended (side by side, in a bounded time) and drawn as the finished post, inked and
    // shadowed as it would ship; those judged side by side, and the best kept if it is good enough.
    if (left(deadline) < JUDGE_MIN_MS) return { reason: "too little time left to judge the options" };
    const masterFrame = frames.get(master)!;
    const shaped = await Promise.all(options.map((option) => cropTo(option.bytes, master)));
    const blendsBy = Math.min(Date.now() + OPTION_BLEND_MS, deadline === undefined ? Number.POSITIVE_INFINITY : deadline - JUDGE_MIN_MS);
    const finishedOptions = await Promise.all(shaped.map((plate) => blended(master, plate, masterFrame, blendsBy)));
    const composites = await Promise.all(
      finishedOptions.map(async ({ plate, shadow }) => ({ bytes: await drawPost(master, plate.bytes, await finishedOn(master, plate, masterFrame, shadow)), mediaType: "image/jpeg" })),
    );
    await debugSave("option", [...finishedOptions.map(({ plate }) => plate.bytes), ...composites.map((made) => made.bytes)]);
    const judged = await judgePostImages({ workspaceId, words, colors: input.drawn.colors, images: composites }, textDeps);
    const best = pickBest(judged, composites.length);
    if (best === null) return { reason: "no option was good enough" };
    const winner = options[best]!;
    const winnerSize = imageDimensions(winner.bytes) ?? { width: RATIOS[master].width, height: RATIOS[master].height };
    if (sizes.length > 1 && left(deadline) < SIZES_MIN_MS) return { reason: "too little time left for the other sizes" };

    // 5. Each size's scene: the winner cropped when little is lost, else made again for that size from itself.
    const sceneAt = async (ratio: Ratio): Promise<Made> => {
      if (ratio === master || cropSuits(winnerSize, { ratio: master, frame: frames.get(master)! }, { ratio, frame: frames.get(ratio)! })) return cropTo(winner.bytes, ratio);
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0 && left(deadline) < RETRY_MIN_MS) break;
        const made = await recomposeScene(briefAt(ratio, 0), winner.bytes, imageDeps).catch(() => ({ images: [] as Uint8Array[], mediaType: "image/png" }));
        const bytes = made.images[0];
        if (bytes && bytes.byteLength > 0 && bytes.byteLength <= MAX_PLATE_BYTES) return cropTo(bytes, ratio);
      }
      // Never the whole post for one size: the winner cropped, if more is lost than is wanted.
      return cropTo(winner.bytes, ratio);
    };

    // 6. Each text inked from the finished plate, as the options were judged.
    // The lead's first size keeps the winner as it was judged, blend and all: never blended twice.
    const finish = async (ratio: Ratio): Promise<AiFrame> => {
      const frame = frames.get(ratio)!;
      const { plate, shadow } = ratio === master ? finishedOptions[best]! : await blended(ratio, await sceneAt(ratio), frame);
      const done = await finishedOn(ratio, plate, frame, shadow);
      const id = await storePlate(db, input.lead, ratio, input.tries, plate.bytes, plate.mediaType);
      return { ...done, plate: id };
    };
    const attempt = (ratio: Ratio): Promise<AiFrame | string> => finish(ratio).catch((error: unknown) => `${describe(error)} at ${ratio}`);
    const results = await Promise.all(sizes.map(attempt));
    // A size that failed gets one more try, so one bad answer does not cost the whole post.
    if (results.some((result) => typeof result === "string") && left(deadline) >= RETRY_MIN_MS) {
      const again = await Promise.all(sizes.map((ratio, index) => (typeof results[index] === "string" ? attempt(ratio) : Promise.resolve(results[index]!))));
      results.splice(0, results.length, ...again);
    }
    const failed = results.filter((result): result is string => typeof result === "string");
    if (failed.length) return { reason: failed.join("; ") };
    const stored = Object.fromEntries(sizes.map((ratio, index) => [ratio, results[index] as AiFrame]));
    const parsed = AiPost.safeParse({ tries: input.tries, frames: stored });
    return parsed.success ? { aiPost: parsed.data } : { reason: `the rebuilt post could not be stored: ${parsed.error.message.slice(0, 200)}` };
  } catch (error) {
    return { reason: describe(error) };
  }
}
