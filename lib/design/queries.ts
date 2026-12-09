import "server-only";
import type { BrandColors, BrandFonts } from "@/lib/brand/defaults";
import { effectiveLook } from "@/lib/brand/look";
import { getBrandKit } from "@/lib/brand/queries";
import { defaultTemplate, TEMPLATE_KEYS, type Channel, type TemplateKey } from "@/lib/campaigns/model";
import { createClient } from "@/lib/db/server";
import type { Json } from "@/lib/db/types";
import { pickBadge } from "@/lib/design/badge";
import { cutoutOf } from "@/lib/design/cutout-key";
import { readDesign, type DesignDoc } from "@/lib/design/document";
import type { PostCopy } from "@/lib/design/inputs";
import { designImageLinks } from "@/lib/design/photo-links";

/** What a graphic needs from its post, besides the stored design. */
export interface DesignPost {
  id: string;
  campaignId: string;
  channel: Channel;
  status: string;
  busy: boolean;
  /** Where the post is in the AI pipeline (passed once it is through review). */
  reviewState: string;
  copy: PostCopy;
  /** Offer text in the post's own words that a cited fact backs, for the badge. */
  badge: string | null;
}

export interface PostDesign {
  doc: DesignDoc;
  revision: number;
}

export interface DesignLook {
  colors: BrandColors;
  fonts: BrandFonts;
  logoUrl: string | null;
  /** Where each photo's subject is, by asset id, as the AI read it. */
  focus?: Record<string, { x: number; y: number }>;
  /** How the logo is drawn, as the AI read it: a page that would hide it is not used. */
  logoTone?: "dark" | "light" | "colorful" | null;
  /** The photos that have a cutout (drawn from the images under cutoutKey(id)), by asset id. */
  cutouts?: Record<string, true>;
  /** The plain backdrop each studio shot was taken on, by asset id. */
  backdrops?: Record<string, string>;
}

interface PostRowForDesign {
  id: string;
  campaign_id: string;
  channel: Channel;
  language: string;
  format: "single" | "carousel";
  status: string;
  busy: boolean;
  headline: string;
  caption: string;
  cta: string;
  slides: Json;
  claims: Json;
  asset_id: string | null;
  template_key: string | null;
  image_text: Json;
  review_state: string;
}

/** The template a post's design falls back to when its stored document cannot be read. */
function fallbackTemplate(post: PostRowForDesign): TemplateKey {
  const known = (TEMPLATE_KEYS as readonly string[]).includes(post.template_key ?? "");
  return known ? (post.template_key as TemplateKey) : defaultTemplate(post.format, post.asset_id !== null);
}

function asSlides(value: Json): PostCopy["slides"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((slide) => {
    if (!slide || typeof slide !== "object" || Array.isArray(slide)) return [];
    const { headline, body } = slide as { headline?: unknown; body?: unknown };
    return [{ headline: typeof headline === "string" ? headline : undefined, body: typeof body === "string" ? body : undefined }];
  });
}

/** The post's checked copy, as one text: what a badge's words must come from. */
function copyOf(post: PostRowForDesign): string {
  const slides = asSlides(post.slides).flatMap((slide) => [slide.headline ?? "", slide.body ?? ""]);
  return [post.headline, post.caption, post.cta, ...slides].join("\n");
}

/** Badge text for each post, by post id (see pickBadge). */
async function badges(posts: PostRowForDesign[]): Promise<Map<string, string>> {
  const claimsByPost = new Map(
    posts.map((post) => [
      post.id,
      (Array.isArray(post.claims) ? post.claims : []).flatMap((claim) => {
        if (!claim || typeof claim !== "object" || Array.isArray(claim)) return [];
        const { text, factId } = claim as { text?: unknown; factId?: unknown };
        return typeof text === "string" && typeof factId === "string" ? [{ text, factId }] : [];
      }),
    ]),
  );
  const ids = [...new Set([...claimsByPost.values()].flat().map((claim) => claim.factId))];
  const found = new Map<string, string>();
  if (ids.length === 0) return found;
  const supabase = await createClient();
  const { data, error } = await supabase.from("facts").select("id, attribute, status").in("id", ids);
  if (error) throw new Error(`Could not read facts: ${error.message}`);
  const facts = new Map(data.map((fact) => [fact.id, { attribute: fact.attribute, status: fact.status }]));
  for (const post of posts) {
    const badge = pickBadge(claimsByPost.get(post.id) ?? [], facts, copyOf(post));
    if (badge) found.set(post.id, badge);
  }
  return found;
}

/** Of the given asset ids, those that still exist in the workspace. */
async function existingAssets(workspace: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const supabase = await createClient();
  const { data, error } = await supabase.from("assets").select("id").eq("workspace_id", workspace).in("id", ids);
  if (error) throw new Error(`Could not read assets: ${error.message}`);
  return new Set(data.map((row) => row.id));
}

/** A design whose chosen photo has since been deleted follows the post's photo again. */
function withoutDeletedPhoto(doc: DesignDoc, existing: Set<string>): DesignDoc {
  if (typeof doc.photo !== "string" || existing.has(doc.photo)) return doc;
  const rest: DesignDoc = { ...doc };
  delete rest.photo;
  return rest;
}

/** The words written for the graphic, when the writer gave any. */
function imageTextOf(value: Json): PostCopy["imageText"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const text = value as { headline?: unknown; subline?: unknown; cta?: unknown; badge?: unknown };
  const string = (field: unknown) => (typeof field === "string" && field.trim() ? field : undefined);
  const found = {
    headline: string(text.headline),
    subline: string(text.subline),
    cta: string(text.cta),
    badge: string(text.badge) ?? null,
  };
  return found.headline || found.subline || found.cta || found.badge ? found : undefined;
}

function toDesignPost(post: PostRowForDesign, badge: string | null): DesignPost {
  return {
    id: post.id,
    campaignId: post.campaign_id,
    channel: post.channel,
    status: post.status,
    busy: post.busy,
    reviewState: post.review_state,
    badge,
    copy: {
      format: post.format,
      language: post.language,
      headline: post.headline,
      caption: post.caption,
      cta: post.cta,
      slides: asSlides(post.slides),
      assetId: post.asset_id,
      imageText: imageTextOf(post.image_text),
    },
  };
}

/**
 * Short-lived links to the given images, by asset id, and to their cutouts by
 * cutoutKey(id) (see designImageLinks). Ids from another workspace are left out.
 */
export async function imageLinks(workspace: string, ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  return designImageLinks(await createClient(), workspace, ids);
}

/** The photos among these links that have a cutout, by asset id. */
function cutoutsIn(links: Record<string, string>): Record<string, true> {
  return Object.fromEntries(Object.keys(links).flatMap((key) => (cutoutOf(key) ? [[cutoutOf(key)!, true] as const] : [])));
}

/**
 * The colours, fonts and logo designs are drawn with: what an owner saved in
 * the brand kit; until then what the AI read off the brand, else the palette
 * named in the business's material, else the app's defaults.
 */
export async function designLook(workspace: string): Promise<DesignLook> {
  const supabase = await createClient();
  const [kit, look] = await Promise.all([getBrandKit(workspace), effectiveLook(supabase, workspace)]);
  const logoUrl = kit.logo.state === "ready" ? kit.logo.url : null;
  return { colors: look.colors, fonts: look.fonts, logoUrl, logoTone: look.logoTone };
}

/** Where each image's subject is, as the AI read it, and the plain backdrop a studio shot was taken on, by asset id. */
async function focalPoints(
  workspace: string,
  ids: (string | null | undefined)[],
): Promise<{ focus: Record<string, { x: number; y: number }>; backdrops: Record<string, string> }> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  if (wanted.length === 0) return { focus: {}, backdrops: {} };
  const supabase = await createClient();
  const { data } = await supabase.from("assets").select("id, tags").eq("workspace_id", workspace).in("id", wanted);
  const found: Record<string, { x: number; y: number }> = {};
  const backdrops: Record<string, string> = {};
  for (const row of data ?? []) {
    const tags = row.tags as { focus?: { x?: unknown; y?: unknown }; backdrop?: unknown } | null;
    const focus = tags?.focus;
    if (focus && typeof focus.x === "number" && typeof focus.y === "number") found[row.id] = { x: focus.x, y: focus.y };
    if (typeof tags?.backdrop === "string" && /^#[0-9a-f]{6}$/i.test(tags.backdrop)) backdrops[row.id] = tags.backdrop;
  }
  return { focus: found, backdrops };
}

const POST_COLUMNS =
  "id, campaign_id, channel, language, format, status, busy, headline, caption, cta, slides, claims, asset_id, template_key, image_text, review_state";

/** Every post's design in a campaign, with what drawing them needs. */
export async function campaignDesigns(workspace: string, campaign: string) {
  const supabase = await createClient();
  const posts = await supabase.from("post_variants").select(POST_COLUMNS).eq("workspace_id", workspace).eq("campaign_id", campaign);
  if (posts.error) throw new Error(`Could not read posts: ${posts.error.message}`);
  const rows = posts.data as PostRowForDesign[];
  const designs = await supabase
    .from("designs")
    .select("post_variant_id, scene, revision")
    .in("post_variant_id", rows.map((post) => post.id));
  if (designs.error) throw new Error(`Could not read designs: ${designs.error.message}`);
  const stored = new Map(designs.data.map((row) => [row.post_variant_id, row]));
  const badge = await badges(rows);
  const docs = rows.map((post) => readDesign(stored.get(post.id)?.scene, fallbackTemplate(post)));
  const chosen = docs.flatMap((doc) => (typeof doc.photo === "string" ? [doc.photo] : []));
  const existing = await existingAssets(workspace, chosen);
  const entries = rows.map((post, index) => {
    const design: PostDesign = { doc: withoutDeletedPhoto(docs[index]!, existing), revision: stored.get(post.id)?.revision ?? 0 };
    return { post: toDesignPost(post, badge.get(post.id) ?? null), design };
  });
  const photos = entries.flatMap(({ post, design }) => [
    design.doc.photo === undefined ? post.copy.assetId : design.doc.photo,
    // A generated background is drawn like a photo.
    design.doc.art?.background ?? null,
  ]);
  const [images, look, { focus, backdrops }] = await Promise.all([imageLinks(workspace, photos), designLook(workspace), focalPoints(workspace, photos)]);
  return { entries, images, look: { ...look, focus, backdrops, cutouts: cutoutsIn(images) } };
}

/** One post's design for the editor, or null when the post is not in this campaign. */
export async function postDesign(workspace: string, campaign: string, postId: string) {
  const supabase = await createClient();
  const [post, design] = await Promise.all([
    supabase
      .from("post_variants")
      .select(POST_COLUMNS)
      .eq("workspace_id", workspace)
      .eq("campaign_id", campaign)
      .eq("id", postId)
      .maybeSingle(),
    supabase.from("designs").select("scene, revision").eq("post_variant_id", postId).maybeSingle(),
  ]);
  if (post.error) throw new Error(`Could not read the post: ${post.error.message}`);
  if (design.error) throw new Error(`Could not read the design: ${design.error.message}`);
  if (!post.data) return null;
  const row = post.data as PostRowForDesign;
  const badge = await badges([row]);
  const doc = readDesign(design.data?.scene, fallbackTemplate(row));
  const existing = await existingAssets(workspace, typeof doc.photo === "string" ? [doc.photo] : []);
  const stored: PostDesign = { doc: withoutDeletedPhoto(doc, existing), revision: design.data?.revision ?? 0 };
  // The post's own photo too, so "Use the post's photo" draws at once.
  const shown = [stored.doc.photo, row.asset_id, stored.doc.art?.background ?? null];
  const [images, look, { focus, backdrops }] = await Promise.all([imageLinks(workspace, shown), designLook(workspace), focalPoints(workspace, shown)]);
  return { post: toDesignPost(row, badge.get(row.id) ?? null), design: stored, images, look: { ...look, focus, backdrops, cutouts: cutoutsIn(images) } };
}
