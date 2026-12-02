import "server-only";
import type { BrandColors, BrandFonts } from "@/lib/brand/defaults";
import { getBrandKit } from "@/lib/brand/queries";
import { defaultTemplate, TEMPLATE_KEYS, type Channel, type TemplateKey } from "@/lib/campaigns/model";
import { createClient } from "@/lib/db/server";
import type { Json } from "@/lib/db/types";
import { readDesign, type DesignDoc } from "@/lib/design/document";
import type { PostCopy } from "@/lib/design/inputs";

/** What a graphic needs from its post, besides the stored design. */
export interface DesignPost {
  id: string;
  campaignId: string;
  channel: Channel;
  status: string;
  busy: boolean;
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

/**
 * Badge text for each post: the words of the first claim the post backs with a
 * discount fact, or failing that a price fact. Text the post's own check has
 * already passed, so the badge adds nothing unchecked.
 */
async function badges(posts: PostRowForDesign[]): Promise<Map<string, string>> {
  const claims = posts.flatMap((post) =>
    (Array.isArray(post.claims) ? post.claims : []).flatMap((claim) => {
      if (!claim || typeof claim !== "object" || Array.isArray(claim)) return [];
      const { text, factId } = claim as { text?: unknown; factId?: unknown };
      return typeof text === "string" && typeof factId === "string" ? [{ post: post.id, text: text.trim(), factId }] : [];
    }),
  );
  const found = new Map<string, string>();
  if (claims.length === 0) return found;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("facts")
    .select("id, attribute")
    .in("id", [...new Set(claims.map((claim) => claim.factId))]);
  if (error) throw new Error(`Could not read facts: ${error.message}`);
  const attribute = new Map(data.map((fact) => [fact.id, fact.attribute]));
  for (const wanted of ["discount", "price"]) {
    for (const claim of claims) {
      if (found.has(claim.post) || attribute.get(claim.factId) !== wanted) continue;
      // A badge is a few words; a long claim stays in the copy only.
      if (claim.text.length > 0 && claim.text.length <= 28) found.set(claim.post, claim.text);
    }
  }
  return found;
}

function toDesignPost(post: PostRowForDesign, badge: string | null): DesignPost {
  return {
    id: post.id,
    campaignId: post.campaign_id,
    channel: post.channel,
    status: post.status,
    busy: post.busy,
    badge,
    copy: {
      format: post.format,
      language: post.language,
      headline: post.headline,
      caption: post.caption,
      cta: post.cta,
      slides: asSlides(post.slides),
      assetId: post.asset_id,
    },
  };
}

/** Short-lived links to the given images, by asset id. Ids from another workspace are left out. */
export async function imageLinks(workspace: string, ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  if (wanted.length === 0) return {};
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("assets")
    .select("id, bucket, storage_path, kind")
    .eq("workspace_id", workspace)
    .in("id", wanted);
  if (error) throw new Error(`Could not read assets: ${error.message}`);
  const links: Record<string, string> = {};
  for (const bucket of ["sources", "assets"] as const) {
    const rows = data.filter((row) => row.bucket === bucket && row.kind !== "video");
    if (rows.length === 0) continue;
    const signed = await supabase.storage.from(bucket).createSignedUrls(rows.map((row) => row.storage_path), 3600);
    const byPath = new Map((signed.data ?? []).map((entry) => [entry.path, entry.signedUrl]));
    for (const row of rows) {
      const url = byPath.get(row.storage_path);
      if (url) links[row.id] = url;
    }
  }
  return links;
}

export async function designLook(workspace: string): Promise<DesignLook> {
  const kit = await getBrandKit(workspace);
  return { colors: kit.colors, fonts: kit.fonts, logoUrl: kit.logo.state === "ready" ? kit.logo.url : null };
}

const POST_COLUMNS =
  "id, campaign_id, channel, language, format, status, busy, headline, caption, cta, slides, claims, asset_id, template_key";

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
  const entries = rows.map((post) => {
    const row = stored.get(post.id);
    const design: PostDesign = { doc: readDesign(row?.scene, fallbackTemplate(post)), revision: row?.revision ?? 0 };
    return { post: toDesignPost(post, badge.get(post.id) ?? null), design };
  });
  const photos = entries.map(({ post, design }) => (design.doc.photo === undefined ? post.copy.assetId : design.doc.photo));
  const [images, look] = await Promise.all([imageLinks(workspace, photos), designLook(workspace)]);
  return { entries, images, look };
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
  const stored: PostDesign = {
    doc: readDesign(design.data?.scene, fallbackTemplate(row)),
    revision: design.data?.revision ?? 0,
  };
  const photo = stored.doc.photo === undefined ? row.asset_id : stored.doc.photo;
  const [images, look] = await Promise.all([imageLinks(workspace, [photo]), designLook(workspace)]);
  return { post: toDesignPost(row, badge.get(row.id) ?? null), design: stored, images, look };
}
