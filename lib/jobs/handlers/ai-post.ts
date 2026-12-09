import {
  cleanPostImage,
  generatePostImage,
  judgePostImages,
  pickBest,
  readPlate,
  readPostLayout,
  writePostBrief,
  type CreativeBrief,
  type PostImageBrief,
  type PostWords,
  type ReferenceKind,
} from "@/lib/ai/post-image";
import { configuredChain, dailyBudgetUsd, spentTodayUsd, type RouterDeps } from "@/lib/ai/router";
import type { EffectiveLook } from "@/lib/brand/look";
import type { CampaignRow } from "@/lib/campaigns/context";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import type { ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";
import { coverCrop, fitProblem, frameFromReading, plateLeftovers, plateProblem, type PostNeeds } from "@/lib/design/ai-post";
import { AiPost, type AiFrame } from "@/lib/design/ai-post-schema";
import { brandFont } from "@/lib/design/fonts";
import { RATIO_KEYS, type Ratio } from "@/lib/design/scene";
import type { TemplateContent, TemplateLook } from "@/lib/design/template-kit";
import { env } from "@/lib/env";
import { imageDimensions } from "@/lib/ingest/image";

/**
 * The campaign's lead post made as a finished design by the image model, the
 * way a studio makes a banner, and rebuilt as layers a person can edit
 * (DesignDoc.aiPost). Only with AI_FINISHED_POSTS=1:
 *
 *   1. the art director writes a creative brief (concept, mood, composition,
 *      where the product and the words go, light, colour, type, what to
 *      avoid) from the post, its facts, the brand and the product photo;
 *   2. the image model makes three finished options at the lead's first
 *      size from that brief and the exact words, with the real product
 *      (its cutout when it has one), the logo and up to three of the
 *      brand's style references attached;
 *   3. the reviewer scores the options side by side as a senior designer
 *      would; the best is kept, if it is good enough;
 *   4. the winner is made at the campaign's other sizes, from itself, so
 *      every channel shows the same design;
 *   5. a vision model reads where each part sits, and the image model makes
 *      a clean copy without the words, logo, button, badge and product: the
 *      plate, read again to make sure nothing is left on it, then kept as one
 *      of the post's own assets;
 *   6. lib/design/ai-post.ts draws the real product, the post's own words,
 *      the real logo and the button on the plate, in every language.
 *
 * Any step that fails, runs out of time or budget, or gives an image the app
 * cannot rebuild (no option good enough; a part missing, off the canvas or
 * overlapping another; words that would not fit in some language) gives up
 * quietly: the art director's design, saved before this starts, stays. A
 * post never waits for this, and nobody sees the scores.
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
    configuredChain("clean_post", "none").length > 0 &&
    configuredChain("read_post_layout", "image").length > 0 &&
    configuredChain("judge_post", "image").length > 0 &&
    configuredChain("post_brief", "none").length > 0
  );
}

/**
 * The least of the run left to start: a brief, the options, their judging,
 * the other sizes, then a reading and a clean copy side by side. Each later
 * stage checks again, so nothing is paid for that could not be finished.
 */
export const AI_POST_MIN_MS = 160_000;
const OPTIONS_MIN_MS = 140_000;
const JUDGE_MIN_MS = 100_000;
const SIZES_MIN_MS = 65_000;
/** Enough for one more try at a size: a new image (or a clean copy), its reading and its check. */
const RETRY_MIN_MS = 50_000;
/** Enough for a second clean of one copy and its check. */
const RECLEAN_MIN_MS = 35_000;
/** Kept back from the run's deadline for storing the plates and saving the design. */
const SAVE_MS = 10_000;
/** Options made for a first design; a redesign from a reviewer's notes makes one, judged the same way. */
export const FIRST_OPTIONS = 3;
const MAX_STYLE_REFERENCES = 3;
/** A style reference larger than this is left out: a few large attachments could sink the request. */
const MAX_STYLE_BYTES = 3 * 1024 * 1024;
/**
 * What a whole finished post may cost (about eight images with Nano Banana
 * Pro): with less of the day's budget left, nothing is paid for that could
 * not be finished.
 */
const MIN_BUDGET_LEFT_USD = 1.2;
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
  /** Which time this is: 1 for the first design, 2 for a redesign. */
  tries: number;
  /** What a reviewer or a person asked to change. */
  notes: string[];
}

export type AiPostResult = { aiPost: AiPost } | { reason: string };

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

/** The brand's logo file, when it is a picture an image model can take (not an SVG). */
async function logoImage(db: ServiceClient, workspaceId: string): Promise<Uint8Array | null> {
  const kit = await db.from("brand_kits").select("logo_source_id").eq("workspace_id", workspaceId).maybeSingle();
  const source = kit.data?.logo_source_id;
  if (!source) return null;
  const { data } = await db.from("assets").select("bucket, storage_path, mime").eq("source_id", source).eq("kind", "image").limit(1).maybeSingle();
  if (!data || !RASTER.has(data.mime ?? "")) return null;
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

/** The two shapes agree to within a hair: the clean copy keeps the banner's framing, so the boxes still line up. */
function sameShape(a: { width: number; height: number }, b: { width: number; height: number }): boolean {
  return Math.abs(a.width / a.height - b.width / b.height) <= 0.02 * (a.width / a.height);
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

const left = (deadline: number | undefined) => (deadline === undefined ? Number.POSITIVE_INFINITY : deadline - Date.now());

type Made = { bytes: Uint8Array; mediaType: string };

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
  const [master, ...rest] = sizes;
  if (!master) return { reason: "no sizes to make" };
  const workspaceId = input.lead.workspace_id;
  const textDeps = { db, deadline, ...deps };
  const imageDeps = { db, deadline: deadline === undefined ? undefined : deadline - SAVE_MS };
  const fonts = { heading: brandFont(input.drawn.fonts.heading).family, body: brandFont(input.drawn.fonts.body).family };
  try {
    if (!(deps.mockMode ?? env().AI_MOCK) && dailyBudgetUsd() - (await spentTodayUsd(db, workspaceId)) < MIN_BUDGET_LEFT_USD) {
      return { reason: "too little of the day's AI budget left" };
    }
    const [product, logo, styles] = await Promise.all([
      productImage(db, workspaceId, input.photo),
      input.drawn.hasLogo ? logoImage(db, workspaceId) : null,
      input.tries === 1 ? styleReferences(db, workspaceId) : [],
    ]);
    if (product === "unusable") return { reason: "the product photo cannot be given to the image model" };
    const needs: PostNeeds = {
      subline: all.some((item) => present(item.subhead)),
      button: all.some((item) => present(item.cta)),
      badge: all.some((item) => present(item.badge)),
      logo: input.drawn.hasLogo,
      // The real product is drawn back where the image put it.
      product: product !== null,
    };

    // 1. The art director's brief. Without one (no answer in time) the image model works from the idea alone.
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
      textDeps,
    ).catch(() => null);

    // The images attached, and what the prompt says each is, from one list.
    const attached = (adapting: Made | null): { kinds: ReferenceKind[]; images: Uint8Array[] } => {
      const list: [ReferenceKind, Uint8Array][] = [];
      if (adapting) list.push(["adapting", adapting.bytes]);
      if (product) list.push([product.kind, product.bytes]);
      if (logo) list.push(["logo", logo]);
      if (!adapting) for (const style of styles) list.push(["style", style]);
      return { kinds: list.map(([kind]) => kind), images: list.map(([, bytes]) => bytes) };
    };
    const brief = (ratio: Ratio, references: ReferenceKind[]): PostImageBrief => ({
      workspaceId,
      ratio,
      words,
      colors: input.drawn.colors,
      fonts,
      mood: input.look.mood,
      imagery: input.look.imagery,
      idea: input.idea,
      creative,
      references,
      adapting: references.includes("adapting") ? master : null,
      notes: input.notes,
    });

    // 2. The options at the lead's first size: one request for all; a model that gives fewer (many make one image a
    //    request) is asked for the rest side by side, one each.
    if (left(deadline) < OPTIONS_MIN_MS) return { reason: "too little time left for the options" };
    const wanted = input.tries === 1 ? FIRST_OPTIONS : 1;
    const first = attached(null);
    const options: Made[] = [];
    const take = (made: { images: Uint8Array[]; mediaType: string }) => {
      for (const bytes of made.images) if (bytes.byteLength > 0 && options.length < wanted) options.push({ bytes, mediaType: made.mediaType });
    };
    take(await generatePostImage(brief(master, first.kinds), first.images, imageDeps, wanted));
    if (options.length > 0 && options.length < wanted && left(deadline) >= JUDGE_MIN_MS) {
      const more = await Promise.all(Array.from({ length: wanted - options.length }, () => generatePostImage(brief(master, first.kinds), first.images, imageDeps, 1)));
      for (const made of more) take(made);
    }
    if (options.length === 0) return { reason: `no image at ${master}` };

    // 3. The reviewer's scores, side by side; the best is kept if it is good enough.
    if (left(deadline) < JUDGE_MIN_MS) return { reason: "too little time left to judge the options" };
    const judged = await judgePostImages({ workspaceId, words, colors: input.drawn.colors, images: options }, textDeps);
    const best = pickBest(judged, options.length);
    if (best === null) return { reason: "no option was good enough" };
    const winner = options[best]!;
    if (rest.length > 0 && left(deadline) < SIZES_MIN_MS) return { reason: "too little time left for the other sizes" };

    const adapt = async (ratio: Ratio): Promise<Made | string> => {
      const references = attached(winner);
      const made = await generatePostImage(brief(ratio, references.kinds), references.images, imageDeps);
      const bytes = made.images[0];
      return bytes && bytes.byteLength > 0 ? { bytes, mediaType: made.mediaType } : `no image at ${ratio}`;
    };
    // 5. Reads the design and cleans it side by side, checks every language's words against what was read, then keeps the plate.
    const finish = async (ratio: Ratio, made: Made | string): Promise<AiFrame | string> => {
      if (typeof made === "string") return made;
      const size = imageDimensions(made.bytes);
      if (!size) return `an unreadable image at ${ratio}`;
      const [reading, cleaned] = await Promise.all([
        readPostLayout({ workspaceId, ratio, image: made.bytes, mediaType: made.mediaType, words, needs }, textDeps).catch((error: unknown) => describe(error)),
        cleanPostImage({ workspaceId, ratio, image: made.bytes, colors: input.drawn.colors, product: needs.product }, imageDeps),
      ]);
      if (typeof reading === "string") return `no reading at ${ratio}: ${reading}`;
      const plate = cleaned.images[0];
      if (!plate || plate.byteLength === 0 || plate.byteLength > MAX_PLATE_BYTES) return `no clean copy at ${ratio}`;
      const plateSize = imageDimensions(plate);
      if (!plateSize || !sameShape(plateSize, size)) return `the clean copy changed shape at ${ratio}`;
      // The plate is drawn covering the canvas from its centre, as the design was read.
      if (coverCrop(plateSize, ratio).width < 0.75 || coverCrop(plateSize, ratio).height < 0.75) return `the image is the wrong shape for ${ratio}`;
      const read = frameFromReading(reading, size, ratio, "00000000-0000-4000-8000-000000000000", needs);
      if ("reason" in read) return read.reason;
      for (const item of all) {
        const problem = fitProblem(read.frame, ratio, item, input.drawn.hasLogo);
        if (problem) return problem;
      }
      // Anything the edit left behind (a word, the logo, the old product) would show under the redrawn layers.
      const leftover = await readPlate({ workspaceId, image: plate, mediaType: cleaned.mediaType, productRemoved: needs.product === true }, { ...textDeps, deadline: imageDeps.deadline }).catch(
        (error: unknown) => `the clean copy could not be checked at ${ratio}: ${describe(error)}`,
      );
      if (typeof leftover === "string") return leftover;
      let clean = { bytes: plate, mediaType: cleaned.mediaType };
      const dirty = plateProblem(leftover, needs.product === true);
      if (dirty) {
        // A clean that missed something is cleaned once more, told what is left, then checked again.
        if (left(deadline) < RECLEAN_MIN_MS) return `${dirty} at ${ratio}`;
        const still = plateLeftovers(leftover, needs.product === true);
        const again = await cleanPostImage({ workspaceId, ratio, image: plate, colors: input.drawn.colors, product: needs.product, still }, imageDeps);
        const second = again.images[0];
        if (!second || second.byteLength === 0 || second.byteLength > MAX_PLATE_BYTES) return `${dirty} at ${ratio}`;
        const secondSize = imageDimensions(second);
        if (!secondSize || !sameShape(secondSize, size)) return `${dirty} at ${ratio}`;
        const recheck = await readPlate({ workspaceId, image: second, mediaType: again.mediaType, productRemoved: needs.product === true }, { ...textDeps, deadline: imageDeps.deadline }).catch(
          (error: unknown) => `the clean copy could not be checked at ${ratio}: ${describe(error)}`,
        );
        if (typeof recheck === "string") return recheck;
        const still2 = plateProblem(recheck, needs.product === true);
        if (still2) return `${still2} at ${ratio}`;
        clean = { bytes: second, mediaType: again.mediaType };
      }
      const id = await storePlate(db, input.lead, ratio, input.tries, clean.bytes, clean.mediaType);
      return { ...read.frame, plate: id };
    };

    // 4 and 5. The winner's own size is finished while its other sizes are made from it.
    const order = [master, ...rest];
    const attempt = (ratio: Ratio, index: number): Promise<AiFrame | string> =>
      (index === 0 ? finish(master, winner) : adapt(ratio).then((made) => finish(ratio, made))).catch((error: unknown) => `${describe(error)} at ${ratio}`);
    const results = await Promise.all(order.map(attempt));
    // A size that failed (a stuck request, a copy that was not clean) gets one more try, so one bad answer
    // does not cost the whole post; the sizes already finished are kept.
    if (results.some((result) => typeof result === "string") && left(deadline) >= RETRY_MIN_MS) {
      const again = await Promise.all(order.map((ratio, index) => (typeof results[index] === "string" ? attempt(ratio, index) : Promise.resolve(results[index]!))));
      results.splice(0, results.length, ...again);
    }
    const failed = results.filter((result): result is string => typeof result === "string");
    if (failed.length) return { reason: failed.join("; ") };
    const frames = Object.fromEntries(sizes.map((ratio, index) => [ratio, results[index] as AiFrame]));
    const parsed = AiPost.safeParse({ tries: input.tries, frames });
    return parsed.success ? { aiPost: parsed.data } : { reason: `the rebuilt post could not be stored: ${parsed.error.message.slice(0, 200)}` };
  } catch (error) {
    return { reason: describe(error) };
  }
}
