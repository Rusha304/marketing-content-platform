import { cleanPostImage, generatePostImage, readPostLayout, type PostImageBrief, type PostWords } from "@/lib/ai/post-image";
import { configuredChain, type RouterDeps } from "@/lib/ai/router";
import type { EffectiveLook } from "@/lib/brand/look";
import type { CampaignRow } from "@/lib/campaigns/context";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import type { ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";
import { coverCrop, fitProblem, frameFromReading, type PostNeeds } from "@/lib/design/ai-post";
import { AiPost, type AiFrame } from "@/lib/design/ai-post-schema";
import { brandFont } from "@/lib/design/fonts";
import { RATIO_KEYS, type Ratio } from "@/lib/design/scene";
import type { TemplateContent, TemplateLook } from "@/lib/design/template-kit";
import { env } from "@/lib/env";
import { imageDimensions } from "@/lib/ingest/image";

/**
 * The campaign's lead post made whole by the image model, the way a designer
 * makes a banner, and rebuilt as layers a person can edit (DesignDoc.aiPost):
 *
 *   1. the finished banner at each size the campaign's channels need: the
 *      first from the product photo and the logo, the others adapting it, so
 *      every channel shows the same design;
 *   2. a vision model reads where each part sits (headline, subline, badge,
 *      button, logo, product) and how it is set;
 *   3. the image model makes a clean copy without the words, logo, button and
 *      badge: the plate, kept as one of the post's own assets;
 *   4. lib/design/ai-post.ts draws the post's own words, the real logo and the
 *      button on the plate, in every language, from the same plates.
 *
 * Any step that fails, runs out of time or budget, or gives an image the app
 * cannot rebuild (a part missing, off the canvas or overlapping another; words
 * that would not fit in some language) gives up quietly: the art director's
 * design, saved before this starts, stays. A post never waits for this.
 */

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];

/** Lets tests run the flow with AI_MOCK=1, where it is off unless AI_POST_DESIGN is "on". */
let onForTests = false;
export function setAiPostForTests(on: boolean) {
  onForTests = on;
}

/** Whether lead posts are made by the image model: set up, and not switched off. */
export function aiPostEnabled(): boolean {
  const setting = env().AI_POST_DESIGN;
  if (setting === "off") return false;
  // The offline stand-in draws plain shapes: the seeded demo and the browser tests keep the art director's layouts.
  if (env().AI_MOCK) return setting === "on" || onForTests;
  return configuredChain("generate_post", "none").length > 0 && configuredChain("clean_post", "none").length > 0 && configuredChain("read_post_layout", "image").length > 0;
}

/** The least of the run left to start: two images made one after the other, then a reading and a clean copy side by side. */
export const AI_POST_MIN_MS = 110_000;
/** Kept back from the run's deadline for storing the plates and saving the design. */
const SAVE_MS = 10_000;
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

/** The product photo to work from: its cut-out when there is one (a clean product on transparency), else the photo. */
async function productImage(db: ServiceClient, workspaceId: string, assetId: string | null): Promise<Uint8Array | null> {
  if (!assetId) return null;
  const { data } = await db.from("assets").select("*").eq("id", assetId).eq("workspace_id", workspaceId).maybeSingle();
  if (!data || data.kind !== "image") return null;
  // Not in every database yet: read defensively.
  const cutout = (data as { cutout_path?: string | null }).cutout_path;
  if (typeof cutout === "string" && cutout) {
    const bytes = await download(db, "assets", cutout);
    if (bytes) return bytes;
  }
  return RASTER.has(data.mime ?? "") ? download(db, data.bucket, data.storage_path) : null;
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

/**
 * Makes the lead post as a finished banner at every size its campaign needs
 * and returns it rebuilt (DesignDoc.aiPost), or why not. Never throws: a
 * failure is a reason, and the art director's design stays.
 */
export async function makeAiPost(db: ServiceClient, input: AiPostInput, deps: Omit<RouterDeps, "db">, deadline: number | undefined): Promise<AiPostResult> {
  if (!aiPostEnabled()) return { reason: "not set up" };
  if (deadline !== undefined && deadline - Date.now() < AI_POST_MIN_MS) return { reason: "too little time left in this run" };
  const [content, ...others] = input.contents;
  if (!content || !present(content.headline)) return { reason: "no headline to draw" };
  const all = [content, ...others];
  const needs: PostNeeds = {
    subline: all.some((item) => present(item.subhead)),
    button: all.some((item) => present(item.cta)),
    badge: all.some((item) => present(item.badge)),
    logo: input.drawn.hasLogo,
  };
  const words: PostWords = { headline: content.headline, subline: content.subhead, badge: content.badge, button: content.cta };
  const sizes = sizesFor(input.campaign.channels, input.lead.channel);
  const [master, ...rest] = sizes;
  if (!master) return { reason: "no sizes to make" };
  const workspaceId = input.lead.workspace_id;
  const imageDeps = { db, deadline: deadline === undefined ? undefined : deadline - SAVE_MS };
  try {
    const [product, logo] = await Promise.all([productImage(db, workspaceId, input.photo), input.drawn.hasLogo ? logoImage(db, workspaceId) : null]);
    const brief = (ratio: Ratio, adapting: Ratio | null): PostImageBrief => ({
      workspaceId,
      ratio,
      words,
      colors: input.drawn.colors,
      fonts: { heading: brandFont(input.drawn.fonts.heading).family, body: brandFont(input.drawn.fonts.body).family },
      mood: input.look.mood,
      imagery: input.look.imagery,
      idea: input.idea,
      hasProduct: product !== null,
      hasLogo: logo !== null,
      adapting,
      notes: input.notes,
    });
    const generate = async (ratio: Ratio, from: Uint8Array | null): Promise<{ bytes: Uint8Array; mediaType: string } | string> => {
      const references = [from, product, logo].filter((image): image is Uint8Array => image !== null);
      const made = await generatePostImage(brief(ratio, from ? master : null), references, imageDeps);
      const bytes = made.images[0];
      return bytes && bytes.byteLength > 0 ? { bytes, mediaType: made.mediaType } : `no image at ${ratio}`;
    };
    // Reads the banner and cleans it side by side, checks every language's words against what was read, then keeps the plate.
    const finish = async (ratio: Ratio, made: { bytes: Uint8Array; mediaType: string } | string): Promise<AiFrame | string> => {
      if (typeof made === "string") return made;
      const size = imageDimensions(made.bytes);
      if (!size) return `an unreadable image at ${ratio}`;
      const [reading, cleaned] = await Promise.all([
        readPostLayout({ workspaceId, ratio, image: made.bytes, mediaType: made.mediaType, words, needs }, { db, deadline, ...deps }).catch((error: unknown) => describe(error)),
        cleanPostImage({ workspaceId, ratio, image: made.bytes, colors: input.drawn.colors }, imageDeps),
      ]);
      if (typeof reading === "string") return `no reading at ${ratio}: ${reading}`;
      const plate = cleaned.images[0];
      if (!plate || plate.byteLength === 0 || plate.byteLength > MAX_PLATE_BYTES) return `no clean copy at ${ratio}`;
      const plateSize = imageDimensions(plate);
      if (!plateSize || !sameShape(plateSize, size)) return `the clean copy changed shape at ${ratio}`;
      // The plate is drawn covering the canvas from its centre, as the banner was read.
      if (coverCrop(plateSize, ratio).width < 0.75 || coverCrop(plateSize, ratio).height < 0.75) return `the image is the wrong shape for ${ratio}`;
      const read = frameFromReading(reading, size, ratio, "00000000-0000-4000-8000-000000000000", needs);
      if ("reason" in read) return read.reason;
      for (const item of all) {
        const problem = fitProblem(read.frame, ratio, item, input.drawn.hasLogo);
        if (problem) return problem;
      }
      const id = await storePlate(db, input.lead, ratio, input.tries, plate, cleaned.mediaType);
      return { ...read.frame, plate: id };
    };

    const first = await generate(master, null);
    const masterBytes = typeof first === "string" ? null : first.bytes;
    if (!masterBytes) return { reason: typeof first === "string" ? first : "no image" };
    const results = await Promise.all([finish(master, first), ...rest.map(async (ratio) => finish(ratio, await generate(ratio, masterBytes)))]);
    const failed = results.filter((result): result is string => typeof result === "string");
    if (failed.length) return { reason: failed.join("; ") };
    const frames = Object.fromEntries(sizes.map((ratio, index) => [ratio, results[index] as AiFrame]));
    const parsed = AiPost.safeParse({ tries: input.tries, frames });
    return parsed.success ? { aiPost: parsed.data } : { reason: `the rebuilt post could not be stored: ${parsed.error.message.slice(0, 200)}` };
  } catch (error) {
    return { reason: describe(error) };
  }
}
