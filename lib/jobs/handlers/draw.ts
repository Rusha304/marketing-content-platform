import { randomUUID } from "node:crypto";
import { z } from "zod";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { composeScene, frameKinds } from "@/lib/design/compose";
import { cutoutsIn, drawnImageUrls } from "@/lib/design/cutout-key";
import { readDesign, type DesignDoc } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
import { designImageLinks } from "@/lib/design/photo-links";
import { readPhotoTags } from "@/lib/design/photo-tags";
import { asSlides, fallbackTemplate, imageTextOf } from "@/lib/design/post-copy";
import type { Ratio, Scene } from "@/lib/design/scene";
import type { ServerImages } from "@/lib/design/server/render";
import { CHECKLIST_FIELDS } from "@/lib/facts/placeholders";
import { RetryLaterError } from "@/lib/jobs/errors";
import { draftOf, lookFor, offerBadge } from "@/lib/jobs/handlers/pipeline";
import type { JobContext } from "@/lib/jobs/runner";
import en from "@/messages/en.json";
import ko from "@/messages/ko.json";

/**
 * draw_post: the server draws a designed post's review images, as the open
 * campaign page does (components/campaigns/preview-drafter.tsx), and hands
 * the post to review_post at once.
 *
 * It claims the post like claim_preview (so an open page skips it), draws
 * each frame the page would, uploads them to the page's path in the private
 * previews bucket, and moves the post on like submit_previews. It never
 * fails the post: when drawing does not work (a font or image that will not
 * load, words no font file draws), it lets the claim go and the post waits
 * as before, for an open page to draw it, or for the review that reads the
 * layout alone after 20 minutes.
 */

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];

const Payload = z.object({
  post_id: z.uuid(),
  campaign_id: z.uuid(),
  /** When the drawing began waiting for the post's words to be checked (kept across its retries). */
  waiting_since: z.iso.datetime().optional(),
});

/** How long the server's claim keeps open pages off the post: drawing takes a second or two. */
const CLAIM_MS = 90_000;
/** How long it waits for the post's check before leaving the post to the page. */
const WAIT_LIMIT_MS = 10 * 60_000;
/** A carousel is reviewed from its first slides, as the page draws them. */
const MAX_SLIDES = 4;
/** As the page draws review images: base size, JPEG at 0.82. */
const QUALITY = 0.82;

/** The path the page uploads to (lib/campaigns/preview-actions.ts), which review_post reads. */
export const previewPath = (workspace: string, post: string, token: string, slide: number, ratio: string) =>
  `${workspace}/${post}/${token}/${slide}-${ratio.replace(":", "x")}.jpg`;

/** Each frame the page draws: a carousel's first slides at its channel's first size, a single image at every size. */
export function framesFor(doc: DesignDoc, inputs: DesignInputs, channel: string): { slide: number; ratio: Ratio }[] {
  const kinds = frameKinds(doc, inputs);
  const ratios = (CHANNEL_IMAGES[channel as keyof typeof CHANNEL_IMAGES]?.ratios ?? ["1:1"]) as readonly Ratio[];
  return kinds.length > 1
    ? kinds.slice(0, MAX_SLIDES).map((_, slide) => ({ slide, ratio: ratios[0]! }))
    : ratios.map((ratio) => ({ slide: 0, ratio }));
}

const FIELD_NAMES: Record<string, Record<string, string>> = {
  en: en.campaigns.flags.fields,
  ko: ko.campaigns.flags.fields,
};

/** A detail still to supply shows by its name in brackets, as on the page, in the post's language where the app has it. */
function placeholderFor(language: string): DesignInputs["placeholder"] {
  const names = FIELD_NAMES[language.split(/[-_]/)[0]?.toLowerCase() ?? ""] ?? FIELD_NAMES.en!;
  return (field) => `[${(CHECKLIST_FIELDS as readonly string[]).includes(field) ? (names[field] ?? field) : field}]`;
}

/** An asset's bytes from storage, or null when the asset is gone (the page draws nothing for it either). */
async function assetBytes(db: ServiceClient, workspace: string, id: string): Promise<Uint8Array | null> {
  const { data, error } = await db.from("assets").select("bucket, storage_path, kind").eq("workspace_id", workspace).eq("id", id).maybeSingle();
  if (error) throw new Error(`Could not read the asset: ${error.message}`);
  if (!data || data.kind === "video") return null;
  const file = await db.storage.from(data.bucket).download(data.storage_path);
  if (file.error || !file.data) throw new Error(`Could not download the asset: ${file.error?.message ?? "no data"}`);
  return new Uint8Array(await file.data.arrayBuffer());
}

/** The brand logo's bytes, from the file the brand kit holds; null when the kit has none ready. */
async function logoBytes(db: ServiceClient, workspace: string): Promise<Uint8Array | null> {
  const kit = await db.from("brand_kits").select("logo_source_id").eq("workspace_id", workspace).maybeSingle();
  const source = kit.data?.logo_source_id;
  if (!source) return null;
  const asset = await db.from("assets").select("id").eq("workspace_id", workspace).eq("source_id", source).eq("kind", "image").limit(1);
  const id = asset.data?.[0]?.id;
  return id ? assetBytes(db, workspace, id) : null;
}

/** An image's bytes from its short-lived link. */
async function linkedBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Could not download an image: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * The post's frames drawn as the page draws them: the stored design, the
 * post's words, the brand look, photo and logo. Its images are linked and
 * chosen as the page links and chooses them (designImageLinks, then
 * drawnImageUrls per frame), so a photo with a cutout is drawn from the
 * cutout where its layout stands the product on its own colours, and the
 * inputs carry the same photoCutouts and photoBackdrops.
 */
export async function drawFrames(db: ServiceClient, row: PostRow): Promise<{ slide: number; ratio: Ratio; bytes: Buffer }[]> {
  const { renderOnServer } = await import("@/lib/design/server/render");
  const { frames, images } = await postDrawing(db, row);
  const drawn = [];
  for (const { scene, ...frame } of frames) {
    drawn.push({ ...frame, bytes: await renderOnServer(scene, images, { pixelRatio: 1, quality: QUALITY }) });
  }
  return drawn;
}

/** What drawFrames draws: each frame's scene, and the images loaded for them. */
export async function postDrawing(db: ServiceClient, row: PostRow): Promise<{ frames: { slide: number; ratio: Ratio; scene: Scene }[]; images: ServerImages }> {
  const { decodeImage } = await import("@/lib/design/server/render");
  const design = await db.from("designs").select("scene").eq("post_variant_id", row.id).maybeSingle();
  if (design.error) throw new Error(`Could not read the design: ${design.error.message}`);
  let doc = readDesign(design.data?.scene, fallbackTemplate(row));
  // A chosen photo deleted since follows the post's photo again, as on the page.
  if (typeof doc.photo === "string") {
    const kept = await db.from("assets").select("id").eq("workspace_id", row.workspace_id).eq("id", doc.photo).maybeSingle();
    if (!kept.data) {
      doc = { ...doc };
      delete doc.photo;
    }
  }
  const photo = doc.photo === undefined ? row.asset_id : doc.photo;
  const background = doc.art?.background ?? null;
  const shown = [...new Set([photo, background].filter((id): id is string => typeof id === "string"))];

  const [{ look, hasLogo }, badge, links, assetRows, logo] = await Promise.all([
    lookFor(db, row.workspace_id),
    offerBadge(db, draftOf(row)),
    designImageLinks(db, row.workspace_id, shown),
    shown.length
      ? db.from("assets").select("id, kind, tags").eq("workspace_id", row.workspace_id).in("id", shown)
      : Promise.resolve({ data: [] as { id: string; kind: string; tags: Json }[], error: null }),
    logoBytes(db, row.workspace_id),
  ]);
  if (assetRows.error) throw new Error(`Could not read the post's images: ${assetRows.error.message}`);
  // An image that is there but could not be linked stops the drawing: a post drawn without it is not the post.
  for (const asset of assetRows.data) if (asset.kind !== "video" && !links[asset.id]) throw new Error("An image of the post could not be linked");
  const { focus, backdrops } = readPhotoTags(assetRows.data);
  const cutouts = cutoutsIn(links);
  // As useDesignInputs builds them on the page.
  const inputs: DesignInputs = {
    post: {
      format: row.format,
      language: row.language,
      headline: row.headline,
      caption: row.caption,
      cta: row.cta,
      slides: asSlides(row.slides),
      assetId: row.asset_id,
      imageText: imageTextOf(row.image_text),
    },
    badge,
    brand: { colors: look.colors, fonts: look.fonts, hasLogo: hasLogo && logo !== null, logoTone: look.logoTone ?? null },
    placeholder: placeholderFor(row.language),
    photoFocus: focus,
    ...(Object.keys(cutouts).length ? { photoCutouts: cutouts } : {}),
    ...(Object.keys(backdrops).length ? { photoBackdrops: backdrops } : {}),
  };

  const frames = framesFor(doc, inputs, row.channel).map((frame) => ({ ...frame, scene: composeScene(doc, inputs, frame.slide, frame.ratio) }));
  // The photo and background, and a cutout only where a frame draws one, as the page's graphic loads them.
  const wanted = Object.assign({}, ...frames.map((frame) => drawnImageUrls(links, [photo, background], frame.scene))) as Record<string, string>;
  // A photo, cutout or logo that does not download or decode stops the drawing too.
  const images: ServerImages = { photos: {}, logo: logo ? await decodeImage(logo) : null };
  for (const [key, url] of Object.entries(wanted)) images.photos[key] = await decodeImage(await linkedBytes(url));
  return { frames, images };
}

/** Lets tests make the drawing fail, to see the page's way still works. */
let failForTests = false;
export function failServerDrawingForTests(fail: boolean) {
  failForTests = fail;
}

async function waitForCheck(db: ServiceClient, job: JobContext["job"], since: string | undefined, retryAfter?: number) {
  const began = since ? Date.parse(since) : Date.now();
  const waited = Date.now() - began;
  // Long enough: the open page, or the review from the layout alone, takes the post.
  if (waited > WAIT_LIMIT_MS) return;
  if (!since) {
    await db
      .from("jobs")
      .update({ payload: { ...(job.payload as Record<string, Json>), waiting_since: new Date(began).toISOString() } })
      .eq("id", job.id)
      .eq("rerun", false);
  }
  throw new RetryLaterError("Waiting to draw the post", retryAfter ?? Math.min(60, Math.max(3, Math.round(waited / 2000))));
}

export async function drawPostJob({ db, job }: JobContext) {
  const payload = Payload.parse(job.payload);
  const found = await db.from("post_variants").select("*").eq("id", payload.post_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (found.error) throw new Error(`Could not load the post: ${found.error.message}`);
  const row = found.data;
  if (!row || row.review_state !== "awaiting_preview") return;
  const now = Date.now();
  const heldUntil = row.preview_claimed_until ? Date.parse(row.preview_claimed_until) : 0;
  // Drawn only once its words are final (checked, not being rewritten), and not while an open page draws it.
  if (!row.checked_at || row.busy || heldUntil > now) {
    await waitForCheck(db, job, payload.waiting_since, heldUntil > now ? Math.ceil((heldUntil - now) / 1000) + 1 : undefined);
    return;
  }

  const token = randomUUID();
  const claimed = await db
    .from("post_variants")
    .update({ preview_token: token, preview_claimed_until: new Date(now + CLAIM_MS).toISOString() })
    .eq("id", row.id)
    .eq("review_state", "awaiting_preview")
    .eq("busy", false)
    .not("checked_at", "is", null)
    .or(`preview_claimed_until.is.null,preview_claimed_until.lt.${new Date(now).toISOString()}`)
    .select("id");
  if (claimed.error) throw new Error(`Could not claim the post: ${claimed.error.message}`);
  // An open page took it a moment ago: it draws the post.
  if (claimed.data.length === 0) return;

  const uploaded: string[] = [];
  const ratios: Ratio[] = [];
  try {
    if (failForTests) throw new Error("Drawing switched off for a test");
    for (const frame of await drawFrames(db, row)) {
      const path = previewPath(row.workspace_id, row.id, token, frame.slide, frame.ratio);
      const put = await db.storage.from("previews").upload(path, frame.bytes, { contentType: "image/jpeg", upsert: true });
      if (put.error) throw new Error(`Could not upload the preview: ${put.error.message}`);
      uploaded.push(path);
      ratios.push(frame.ratio);
    }
    if (uploaded.length === 0) throw new Error("Nothing to draw");
  } catch (error) {
    console.warn(`Post ${row.id} was not drawn on the server, so it waits for the page: ${error instanceof Error ? error.message : String(error)}`);
    if (uploaded.length) await db.storage.from("previews").remove(uploaded);
    // The claim goes at once, so an open page draws the post now.
    await db.from("post_variants").update({ preview_claimed_until: null }).eq("id", row.id).eq("preview_token", token);
    return;
  }

  // As submit_previews: only while the claim is still this drawing's and the words are still final.
  const moved = await db
    .from("post_variants")
    .update({ review_state: "reviewing", preview_claimed_until: null })
    .eq("id", row.id)
    .eq("review_state", "awaiting_preview")
    .eq("preview_token", token)
    .eq("busy", false)
    .not("checked_at", "is", null)
    .select("id");
  if (moved.error) throw new Error(`Could not hand the post to review: ${moved.error.message}`);
  if (moved.data.length === 0) {
    // The design or words changed meanwhile: they are drawn again by the run that change queued.
    await db.storage.from("previews").remove(uploaded);
    return;
  }
  const queued = await db.rpc("enqueue_job", {
    ws: row.workspace_id,
    job: "review_post",
    job_payload: { post_id: row.id, campaign_id: row.campaign_id, preview: token, ratios: [...new Set(ratios)] },
    key: `review_post:${row.id}`,
  });
  if (queued.error) {
    // Put back, so the post is not left in review with no review to come: the next run draws it again.
    await db.from("post_variants").update({ review_state: "awaiting_preview" }).eq("id", row.id).eq("review_state", "reviewing").eq("preview_token", token);
    await db.storage.from("previews").remove(uploaded);
    throw new Error(`Could not queue review_post: ${queued.error.message}`);
  }
}
