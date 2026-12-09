import { createHash } from "node:crypto";
import { z } from "zod";
import { makeIllustration } from "@/lib/ai/brand";
import { polishPost } from "@/lib/ai/campaign";
import type { Media } from "@/lib/ai/models";
import { directArt, mockDesign, mockReview, passes, reviewPost, sanitizeDesign, type DesignBrief, type ReviewInput } from "@/lib/ai/pipeline";
import { configuredChain, type RouterDeps } from "@/lib/ai/router";
import type { FixKind, PostDraft, ReviewIssue, ReviewVerdict } from "@/lib/ai/schemas";
import { effectiveLook, type EffectiveLook } from "@/lib/brand/look";
import { savedContext, type CampaignRow } from "@/lib/campaigns/context";
import { TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { limits } from "@/lib/config";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { artLook, designFingerprint, logoShows } from "@/lib/design/art";
import { composeScene, frameContent, frameKinds } from "@/lib/design/compose";
import { composedFallbacks } from "@/lib/design/layout/engine";
import type { TemplateLook } from "@/lib/design/template-kit";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { ACCENT_ROLES, COLOR_MODES, DECOR_STYLES, FONT_PAIRING_KEYS, type ArtDirection } from "@/lib/design/art-schema";
import { pickBadge } from "@/lib/design/badge";
import { biggerLogo } from "@/lib/design/layout/rules";
import { AI_POST_TRIES } from "@/lib/design/ai-post-schema";
import { placeParts } from "@/lib/design/ai-post";
import { defaultDesign, readDesign, type DesignDoc } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
import type { Ratio } from "@/lib/design/scene";
import { compositionKey, describeComposition, lookKey, lookOfKey, type Composition } from "@/lib/design/layout/schema";
import { env } from "@/lib/env";
import { imageDimensions } from "@/lib/ingest/image";
import { RetryLaterError } from "@/lib/jobs/errors";
import { checkedAltText, copyFields, typedText } from "@/lib/jobs/handlers/copy";
import { AI_POST_MIN_MS, aiPostEnabled, firstDesignWaits, makeAiPost } from "@/lib/jobs/handlers/ai-post";
import { ensureCutout } from "@/lib/jobs/handlers/cutout";
import { fitLayout, layoutKey, makeLayoutUnique, type LayoutMaterial } from "@/lib/jobs/handlers/layouts";
import type { JobContext } from "@/lib/jobs/runner";

/**
 * The AI pipeline's jobs, per post:
 *
 *   design_post → draw_post (or the open page) draws previews → review_post → polish_post → …
 *
 * A post is designed by the art director, drawn at review size by the server
 * (draw.ts; an open campaign page draws one the server could not), and reviewed (copy and graphic together). A post that does not pass is
 * polished (its words by the writer, its design by the art director) and
 * reviewed again, at most limits.review.maxRounds times; then it is shown with
 * what is left for a person. The campaign's stage follows its posts.
 *
 * Every step moves the post from the state it found it in, and only if the
 * post is still there (compare and set), so a step running twice, or beside
 * a person's change, never undoes the other. A step run again after it moved
 * the post on (it failed afterwards, say) finishes what it had left: queuing
 * the next step, or finishing the campaign.
 */

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];
export type ReviewState = "written" | "designing" | "awaiting_preview" | "reviewing" | "fixing" | "passed" | "attention";

const PostPayload = z.object({ post_id: z.uuid(), campaign_id: z.uuid() });
const ReviewPayload = PostPayload.extend({
  preview: z.uuid().optional(),
  ratios: z.array(z.string()).max(40).optional(),
  /** When the review began waiting for the post's check (kept across its retries). */
  waiting_since: z.iso.datetime().optional(),
});

/** Lets tests supply language models; the job runner uses the defaults. */
let testDeps: Omit<RouterDeps, "db"> = {};
export function setPipelineDepsForTests(deps: Omit<RouterDeps, "db">) {
  testDeps = deps;
}

async function loadCampaign(db: ServiceClient, workspaceId: string, id: string): Promise<CampaignRow | null> {
  const { data, error } = await db.from("campaigns").select("*").eq("id", id).eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error(`Could not load the campaign: ${error.message}`);
  return data;
}

async function loadPost(db: ServiceClient, workspaceId: string, id: string): Promise<PostRow | null> {
  const { data, error } = await db.from("post_variants").select("*").eq("id", id).eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error(`Could not load the post: ${error.message}`);
  return data;
}

async function enqueue(db: ServiceClient, workspaceId: string, job: Database["public"]["Enums"]["job_type"], payload: NonNullable<Json>, key: string) {
  const { error } = await db.rpc("enqueue_job", { ws: workspaceId, job, job_payload: payload, key });
  if (error) throw new Error(`Could not queue ${job}: ${error.message}`);
}

type PostUpdate = Database["public"]["Tables"]["post_variants"]["Update"];

/**
 * Moves a post on from `from`, only if it is still there. Returns whether it
 * moved; a failed write throws, so the job is tried again.
 */
async function transition(db: ServiceClient, row: PostRow, from: ReviewState, fields: PostUpdate): Promise<boolean> {
  const { data, error } = await db.from("post_variants").update(fields).eq("id", row.id).eq("review_state", from).select("id");
  if (error) throw new Error(`Could not move the post on from ${from}: ${error.message}`);
  return data.length > 0;
}

/** The post as the writers see it. */
export function draftOf(row: PostRow): PostDraft {
  const concept = row.concept as PostDraft["concept"] | undefined;
  const imageText = row.image_text as PostDraft["imageText"] | undefined;
  return {
    channel: row.channel,
    language: row.language,
    format: row.format,
    headline: row.headline,
    caption: row.caption,
    cta: row.cta,
    link: row.link,
    hashtags: row.hashtags,
    slides: Array.isArray(row.slides) && row.slides.length ? (row.slides as PostDraft["slides"]) : undefined,
    claims: (row.claims as PostDraft["claims"]) ?? [],
    templateKey: row.template_key ?? "announcement",
    assetId: row.asset_id,
    ...(concept && Object.keys(concept).length ? { concept } : {}),
    ...(imageText && Object.keys(imageText).length ? { imageText } : {}),
  };
}

/** Whether a post's review is settled: shown to people, passed or not. */
export const settled = (state: string) => state === "passed" || state === "attention";

/** Whether the post may still change: not yet submitted for review, or sent back. */
const editable = (row: PostRow) => row.status === "draft" || row.status === "changes_requested";

/** How review images are drawn: by the server (the page as a fallback), by the open page alone, or not at all. */
let previewModeForTests: "server" | "browser" | "skip" | null = null;
export function setPreviewModeForTests(mode: "server" | "browser" | "skip" | null) {
  previewModeForTests = mode;
}
const previewMode = () => previewModeForTests ?? env().REVIEW_PREVIEWS;
const previewsSkipped = () => previewMode() === "skip";

/**
 * Whether no model is set up for a task at all (a deployment without that
 * chain), as against every model being busy for now. Such a post is designed
 * or reviewed by the offline stand-in rather than waiting for hours.
 */
function unconfigured(task: "design_post" | "review_post", media: Media): boolean {
  if (env().AI_MOCK || Object.keys(testDeps).length > 0) return false;
  return configuredChain(task, media).length === 0;
}

/**
 * A model answered: the post's waiting note goes (unless a rewrite of it is
 * what waits), and a campaign shown as waiting for AI is shown as being
 * generated again once nothing in it waits any more: no other post's step,
 * and no language still to be written. It finishes either way
 * (finishCampaign); this only takes the alert away.
 */
export async function resume(db: ServiceClient, campaign: CampaignRow, row: PostRow) {
  if (row.waiting_for_model) {
    await db.from("post_variants").update({ waiting_for_model: false }).eq("id", row.id).eq("busy", false);
  }
  if (campaign.status !== "needs_model") return;
  const [posts, writing] = await Promise.all([
    db.from("post_variants").select("id", { count: "exact", head: true }).eq("campaign_id", campaign.id).eq("waiting_for_model", true),
    db
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", campaign.workspace_id)
      .in("type", ["generate_campaign", "transcreate_campaign"])
      .eq("status", "queued")
      .eq("payload->>campaign_id", campaign.id),
  ]);
  if (posts.error || writing.error) throw new Error(`Could not read what the campaign waits for: ${(posts.error ?? writing.error)!.message}`);
  if ((posts.count ?? 0) > 0 || (writing.count ?? 0) > 0) return;
  const { error } = await db
    .from("campaigns")
    .update({ status: "generating", error_code: null, error_params: {} })
    .eq("id", campaign.id)
    .eq("status", "needs_model");
  if (error) throw new Error(`Could not resume the campaign: ${error.message}`);
  campaign.status = "generating";
}

/**
 * The campaign's stage, from its posts: writing until every language has its
 * posts; written while they wait for a person to read them; then the earliest
 * stage any post is in; then ready. Posts whose words are still being checked
 * before design count as writing.
 */
export async function refreshStage(db: ServiceClient, campaign: CampaignRow) {
  const { data: posts, error } = await db.from("post_variants").select("language, review_state").eq("campaign_id", campaign.id);
  if (error) throw new Error(`Could not read posts: ${error.message}`);
  const written = campaign.languages.every(
    (language) => posts.filter((post) => post.language === language).length === campaign.channels.length,
  );
  const has = (state: ReviewState) => posts.some((post) => post.review_state === state);
  const waiting = campaign.pause_after_writing && !campaign.written_released_at && Array.isArray(campaign.options);
  // Options written, none picked yet: waiting for a person.
  const choosing = waiting && campaign.chosen_option === null && Array.isArray(campaign.options) && campaign.options.length > 0;
  const stage = choosing
    ? "written"
    : !written
    ? "writing"
    : waiting && has("written")
      ? "written"
      : has("designing")
        ? "designing"
        : has("awaiting_preview") || has("reviewing")
          ? "reviewing"
          : has("fixing")
            ? "polishing"
            : has("written")
              ? "writing"
              : "ready";
  if (stage !== campaign.stage) {
    await db.from("campaigns").update({ stage }).eq("id", campaign.id);
    campaign.stage = stage;
  }
}

/**
 * A written post whose words and sentences are checked goes on to the
 * designer, once a person asked for the campaign's posts to be designed or
 * straight away where the workspace skips that step. Read afresh, so a
 * release made while the checks ran is seen.
 */
export async function afterWriting(db: ServiceClient, campaignId: string, postId: string) {
  const campaign = await db.from("campaigns").select("*").eq("id", campaignId).maybeSingle();
  if (campaign.error) throw new Error(`Could not load the campaign: ${campaign.error.message}`);
  if (!campaign.data) return;
  const post = await db.from("post_variants").select("*").eq("id", postId).maybeSingle();
  if (post.error) throw new Error(`Could not load the post: ${post.error.message}`);
  const row = post.data;
  const c = campaign.data;
  const going = c.status === "generating" || c.status === "needs_model";
  // Posts written before campaigns had options (no options to pick from) are not held back.
  const released = !c.pause_after_writing || !!c.written_released_at || !Array.isArray(c.options);
  if (row && going && row.review_state === "written" && row.checked_at && row.statements_checked_at && !row.busy && released) {
    if (await transition(db, row, "written", { review_state: "designing" })) {
      await enqueue(db, row.workspace_id, "design_post", { post_id: row.id, campaign_id: row.campaign_id }, `design_post:${row.id}`);
    }
  }
  await refreshStage(db, c);
}

/** How long a post may wait for its sentence check before it goes on without it. */
const CHECK_STALLED_AFTER_MS = 10 * 60 * 1000;

/**
 * Housekeeping for written posts. A sentence check that never finished (its
 * job died) is given up, so the post is not stuck; and a checked post whose
 * campaign was released (or skips the pause) is handed on, in case the
 * release and the check crossed.
 */
export async function settleWrittenPosts(db: ServiceClient, stalledAfterMs = CHECK_STALLED_AFTER_MS): Promise<number> {
  const before = new Date(Date.now() - stalledAfterMs).toISOString();
  const stalled = await db
    .from("post_variants")
    .update({ statements_checked_at: new Date().toISOString() })
    .eq("review_state", "written")
    .eq("busy", false)
    .is("statements_checked_at", null)
    .lt("checked_at", before)
    .select("id, campaign_id");
  if (stalled.error) throw new Error(`Could not settle stalled sentence checks: ${stalled.error.message}`);
  const waiting = await db
    .from("post_variants")
    .select("id, campaign_id")
    .eq("review_state", "written")
    .eq("busy", false)
    .not("checked_at", "is", null)
    .not("statements_checked_at", "is", null)
    .lt("statements_checked_at", before)
    .limit(50);
  if (waiting.error) throw new Error(`Could not read written posts: ${waiting.error.message}`);
  const posts = [...stalled.data, ...waiting.data];
  for (const post of posts) await afterWriting(db, post.campaign_id, post.id);
  // A post still waiting to be designed a while after its campaign's first post went on (that post
  // failed, or the hand-off was missed) runs its design again: it takes the shared design, or makes its own.
  const undesigned = await db
    .from("post_variants")
    .select("id, campaign_id, workspace_id")
    .eq("review_state", "designing")
    .lt("updated_at", new Date(Date.now() - 3 * 60 * 1000).toISOString())
    .limit(50);
  if (undesigned.error) throw new Error(`Could not read posts waiting to be designed: ${undesigned.error.message}`);
  // Not one whose design is already queued or running: queueing it again would cut short a wait for a model.
  // Nor one a person's adjustment of the campaign is designing: that job designs it, with what was asked.
  const keys = [
    ...undesigned.data.map((post) => `design_post:${post.id}`),
    ...new Set(undesigned.data.map((post) => `adjust_campaign_look:${post.campaign_id}`)),
  ];
  const busy = keys.length
    ? await db.from("jobs").select("dedupe_key").in("dedupe_key", keys).in("status", ["queued", "running"])
    : { data: [], error: null };
  if (busy.error) throw new Error(`Could not read design jobs: ${busy.error.message}`);
  const queued = new Set(busy.data.map((job) => job.dedupe_key));
  for (const post of undesigned.data) {
    if (queued.has(`design_post:${post.id}`) || queued.has(`adjust_campaign_look:${post.campaign_id}`)) continue;
    await enqueue(db, post.workspace_id, "design_post", { post_id: post.id, campaign_id: post.campaign_id }, `design_post:${post.id}`);
  }
  return posts.length + undesigned.data.length;
}

/**
 * Shows a post the pipeline cannot go on with (it was submitted meanwhile,
 * or its check never finished), as it is, for a person to look at, so the
 * campaign can still finish.
 */
async function showAsIs(db: ServiceClient, campaign: CampaignRow, row: PostRow, from: ReviewState) {
  const moved = await transition(db, row, from, {
    review_state: "attention",
    revealed_at: new Date().toISOString(),
    preview_token: null,
    preview_claimed_until: null,
  });
  if (moved && !row.checked_at && !row.busy) {
    await enqueue(db, row.workspace_id, "check_post", { post_id: row.id, campaign_id: row.campaign_id }, `check_post:${row.id}`);
  }
  await refreshStage(db, campaign);
  await finishCampaign(db, campaign);
}

/** The brand look, and whether a logo is ready to draw. */
export async function lookFor(db: ServiceClient, workspaceId: string): Promise<{ look: EffectiveLook; hasLogo: boolean }> {
  const [look, kit] = await Promise.all([
    effectiveLook(db, workspaceId),
    db.from("brand_kits").select("logo_source_id").eq("workspace_id", workspaceId).maybeSingle(),
  ]);
  const logo = kit.data?.logo_source_id;
  if (!logo) return { look, hasLogo: false };
  const asset = await db.from("assets").select("id").eq("source_id", logo).eq("kind", "image").limit(1);
  return { look, hasLogo: (asset.data?.length ?? 0) > 0 };
}

/**
 * A design in words, for the art director's list of designs to differ from
 * and for the reviewer: the composed layout when there is one (what the post
 * looks like), then the art direction's colours, fonts and touches.
 */
export function describeDesign(template: string, art: ArtDirection | undefined, layout?: Composition): string {
  const shape = layout ? `layout: ${describeComposition(layout)}` : `template ${template}`;
  if (!art) return shape;
  return [
    shape,
    `mode ${art.mode}`,
    `accent ${art.accent}`,
    `fonts ${art.fonts}`,
    `decor ${art.decor}`,
    art.mirror ? "mirrored" : null,
    `photo ${art.photo}`,
    `logo ${art.logo}`,
    art.background ? "generated background" : null,
    art.extras.length ? `extras ${art.extras.map((extra) => extra.kind).join("/")}` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

type DesignRow = Pick<Database["public"]["Tables"]["designs"]["Row"], "post_variant_id" | "template_key" | "scene" | "fingerprint">;

const docOf = (design: Pick<DesignRow, "scene" | "template_key">) => readDesign(design.scene, design.template_key as TemplateKey);
const describedRow = (design: DesignRow) => {
  const doc = docOf(design);
  return describeDesign(design.template_key, doc.art, doc.layout);
};

/** How many designs the art director is shown to differ from: the campaign's first, then the workspace's latest. */
const DESCRIBED = 14;

/**
 * Designs to differ from: the workspace's latest ones, never the campaign's
 * own. A campaign's posts share one design on purpose (one look, drawn at
 * each post's size), so its other posts are not variety to avoid: a lead
 * designed again would otherwise be pushed off the very design its followers
 * show. Only the layout keys siblings hold in post_variants.layout_key are
 * kept (the database keeps them unique per campaign; under one look only the
 * lead holds one), and the workspace's recent ones are avoided when a free
 * one is left.
 */
async function designsToAvoid(
  db: ServiceClient,
  row: PostRow,
): Promise<{
  described: string[];
  compositions: string[];
  fingerprints: Set<string>;
  campaignKeys: Set<string>;
  recentKeys: Set<string>;
  siblings: number;
}> {
  const [siblings, latest] = await Promise.all([
    db.from("post_variants").select("id, layout_key").eq("campaign_id", row.campaign_id).neq("id", row.id),
    db
      .from("designs")
      .select("post_variant_id, template_key, scene, fingerprint")
      .eq("workspace_id", row.workspace_id)
      .neq("post_variant_id", row.id)
      .order("updated_at", { ascending: false })
      .limit(60),
  ]);
  if (siblings.error) throw new Error(`Could not read the campaign's posts: ${siblings.error.message}`);
  if (latest.error) throw new Error(`Could not read designs: ${latest.error.message}`);
  const siblingIds = new Set(siblings.data.map((sibling) => sibling.id));
  const recent = latest.data.filter((design) => !siblingIds.has(design.post_variant_id));
  const keysOf = (designs: DesignRow[]) => designs.flatMap((design) => {
    const layout = docOf(design).layout;
    return layout ? [layoutKey(layout)] : [];
  });
  return {
    // Only designs the art director made: a post not designed yet shows its starting template, which says nothing.
    described: recent
      .filter((design) => design.fingerprint !== null || docOf(design).layout)
      .slice(0, DESCRIBED)
      .map(describedRow),
    // Their compositionKeys, for the offline art director to pass over.
    compositions: recent.flatMap((design) => {
      const layout = docOf(design).layout;
      return layout ? [compositionKey(layout)] : [];
    }),
    fingerprints: new Set(recent.flatMap((design) => (design.fingerprint ? [design.fingerprint] : []))),
    // The keys siblings hold, which the database will not let this post take.
    campaignKeys: new Set(siblings.data.flatMap((sibling) => (sibling.layout_key ? [lookOfKey(sibling.layout_key) ?? sibling.layout_key] : []))),
    recentKeys: new Set(keysOf(recent)),
    siblings: siblingIds.size,
  };
}

/**
 * The fingerprint of what a design draws: a photo treatment with no photo,
 * or a logo place with no logo, draws nothing different, so it does not make
 * a design its own. A composed layout is drawn instead of the template, so
 * its key takes the template's place: 16 hex characters of the art and 16 of
 * the layout.
 */
function drawnFingerprint(template: TemplateKey, art: ArtDirection, drawn: { photo: boolean; logo: boolean }, layout?: Composition): string {
  const look = designFingerprint(layout ? "composed" : template, { ...art, photo: drawn.photo ? art.photo : "natural", logo: drawn.logo ? art.logo : "auto" });
  return layout ? `${look}${createHash("sha256").update(compositionKey(layout)).digest("hex").slice(0, 16)}` : look;
}

/**
 * Changes a design that repeats one already made just enough to make it its
 * own: mirrored, then another colour mode, accent, font pairing and
 * decoration in turn, which gives hundreds of variants of one choice.
 * `unique` is false only when every variant is taken. A composed layout
 * (made unique on its own, see layouts.ts) is part of what is compared.
 */
export function makeUnique(
  template: TemplateKey,
  art: ArtDirection,
  taken: Set<string>,
  drawn: { photo: boolean; logo: boolean } = { photo: true, logo: true },
  /** Whether a variant may be drawn as chosen (its page shows the logo); variants that may not are skipped. */
  allowed: (art: ArtDirection) => boolean = () => true,
  layout?: Composition,
): { art: ArtDirection; fingerprint: string; unique: boolean } {
  const fingerprint = drawnFingerprint(template, art, drawn, layout);
  if (!taken.has(fingerprint)) return { art, fingerprint, unique: true };
  const decors = DECOR_STYLES.filter((style) => style !== "none");
  const turn = <T>(list: readonly T[], from: T, by: number): T => (by === 0 ? from : list[(Math.max(0, list.indexOf(from)) + by) % list.length]!);
  // Mirror changes most cheaply, colour mode next, then accent, fonts and decoration.
  const sizes = [2, COLOR_MODES.length, ACCENT_ROLES.length, FONT_PAIRING_KEYS.length, decors.length];
  const total = sizes.reduce((product, size) => product * size, 1);
  for (let n = 1; n < total; n++) {
    let rest = n;
    const step = sizes.map((size) => {
      const digit = rest % size;
      rest = Math.floor(rest / size);
      return digit;
    });
    const candidate: ArtDirection = {
      ...art,
      seed: (art.seed + 97 * n) % 10_000,
      mirror: step[0] === 1 ? !art.mirror : art.mirror,
      mode: turn(COLOR_MODES, art.mode, step[1]!),
      accent: turn(ACCENT_ROLES, art.accent, step[2]!),
      fonts: turn(FONT_PAIRING_KEYS, art.fonts, step[3]!),
      decor: turn(decors, art.decor, step[4]!),
    };
    if (!allowed(candidate)) continue;
    const next = drawnFingerprint(template, candidate, drawn, layout);
    if (!taken.has(next)) return { art: candidate, fingerprint: next, unique: true };
  }
  return { art, fingerprint, unique: false };
}

/**
 * How many times a post tries for a free layout when its siblings keep taking
 * the one it found. Each lost try means a sibling took a layout, so a post
 * tries at least once more than it has siblings.
 */
const CLAIM_TRIES = 12;

/** The layout keys the campaign's other posts hold now. */
async function heldKeys(db: ServiceClient, row: PostRow): Promise<string[]> {
  const { data, error } = await db.from("post_variants").select("layout_key").eq("campaign_id", row.campaign_id).neq("id", row.id).not("layout_key", "is", null);
  if (error) throw new Error(`Could not read the campaign's layouts: ${error.message}`);
  return data.flatMap((sibling) => (sibling.layout_key ? [lookOfKey(sibling.layout_key) ?? sibling.layout_key] : []));
}

/**
 * The words the post's first frame draws (its single image, or a carousel's
 * cover), picked exactly as the graphic picks them (frameContent), with the
 * frame's kind and the sizes it is drawn at. `badge` is the offer the graphic
 * shows when the writer gave none (offerBadge).
 */
function graphicWords(row: PostRow, assetId: string | null, badge: string | null, look: TemplateLook, doc?: DesignDoc) {
  const draft = draftOf(row);
  const inputs: DesignInputs = {
    post: {
      format: draft.format,
      language: draft.language,
      headline: draft.headline,
      caption: draft.caption,
      cta: draft.cta,
      slides: draft.slides ?? [],
      assetId,
      ...(draft.imageText ? { imageText: draft.imageText } : {}),
    },
    badge,
    brand: { colors: look.colors, fonts: look.fonts, hasLogo: look.hasLogo },
    // A detail still to be supplied shows by name, about this long.
    placeholder: (field) => `[${field.replace(/_/g, " ")}]`,
  };
  const document = doc ?? defaultDesign((row.template_key ?? "announcement") as TemplateKey);
  return { content: frameContent(document, inputs, 0), kind: frameKinds(document, inputs)[0] ?? "single", ratios: CHANNEL_IMAGES[row.channel].ratios, inputs };
}

/**
 * The look a design is drawn in, as the fit checks must see it: the art
 * direction's colours and fonts, and the logo at the size the design keeps
 * (a person's bigger logo), which takes room from the words.
 */
export function lookAsDrawn(look: Pick<EffectiveLook, "colors" | "fonts" | "logoTone">, hasLogo: boolean, art: ArtDirection | undefined, logoScale: number | undefined): TemplateLook {
  // Used for composed layouts, which plate the logo (art.ts logoChip): drawn in the mode chosen, as composeScene draws them.
  return { ...artLook({ colors: look.colors, fonts: look.fonts, hasLogo, logoTone: look.logoTone, logoChip: true }, art), ...(logoScale ? { logoScale } : {}) };
}

/** The words collapsing to a plain poster, or to the smallest type, is a layout that does not suit them. */
const crammed = (reason: string) => reason.includes("plain poster") || reason.includes("words level 2");

/** Whether a layout holds the post's words at every size it is drawn at, for the fit check. */
function fitsWords(row: PostRow, assetId: string | null, badge: string | null, look: TemplateLook): (layout: Composition) => boolean {
  const { content, kind, ratios } = graphicWords(row, assetId, badge, look);
  return (layout) => ratios.every((ratio) => !composedFallbacks(layout, kind, ratio, look, content).some(crammed));
}

/**
 * Words the post's own layout cannot hold, as a problem the writer fixes by
 * writing shorter ones. The layout is picked to fit the words, but when no
 * variant does (a long subline in a narrow column) the words would be drawn
 * at the smallest size, the subline even cut short; and a rewrite can make
 * them longer. The check runs at every review, so a rewrite is checked too.
 * The part named is the one that gave way at a size that ended crammed.
 */
export function fitFinding(row: PostRow, assetId: string | null, badge: string | null, look: TemplateLook, layout: Composition, doc: DesignDoc): ReviewInput["found"][number] | null {
  const { content, kind, ratios } = graphicWords(row, assetId, badge, look, doc);
  const reasons = ratios.flatMap((ratio) => {
    const tried = composedFallbacks(layout, kind, ratio, look, content);
    return tried.some(crammed) ? tried : [];
  });
  if (reasons.length === 0) return null;
  // A carousel's cover draws its first slide, which the writer changes with the rest of the copy.
  const cover = kind === "cover";
  const fix: FixKind = cover ? "rewrite_copy" : "rewrite_image_text";
  const gave = (what: string) => reasons.some((reason) => reason.includes(what));
  const part =
    gave("subhead too long") && content.subhead
      ? { name: "subline", text: content.subhead, least: 12 }
      : gave("headline too long") && content.headline
        ? { name: cover ? "first slide's headline" : "headline", text: content.headline, least: 8 }
        : gave("button too wide") && content.cta
          ? { name: "button label", text: content.cta, least: 8 }
          : gave("no place for the badge") && content.badge
            ? { name: "badge", text: content.badge, least: 6 }
            : null;
  if (!part) {
    return {
      area: "text_fit",
      problem: cover
        ? "The first slide's words do not fit the cover's layout: they would be drawn at the smallest size. Write a shorter first slide."
        : "The words on the graphic do not fit its layout: they would be drawn at the smallest size. Write a shorter headline and subline for the graphic.",
      fix,
    };
  }
  // Always shorter than it is now: a short line in Japanese or Chinese can still be too wide.
  const length = Array.from(part.text).length;
  const target = Math.max(1, Math.min(length - 1, Math.max(part.least, Math.floor(length * 0.6))));
  return {
    area: "text_fit",
    problem: `The ${part.name} on the graphic is too long for its layout: it would be drawn at the smallest size or cut short. Rewrite it in at most ${target} characters, keeping its meaning.`,
    fix,
  };
}

/**
 * Words too long for the places of a post the image model made (a rewrite,
 * or a confirmed detail, made them longer), as a problem the writer fixes by
 * writing shorter ones. Only words that would not fit count: the places are
 * the picture's, and the layers are drawn wherever they are.
 */
export function aiPostFitFinding(row: PostRow, assetId: string | null, badge: string | null, look: TemplateLook, doc: DesignDoc): ReviewInput["found"][number] | null {
  if (!doc.aiPost) return null;
  const { content, kind, ratios } = graphicWords(row, assetId, badge, look, doc);
  if (kind !== "single") return null;
  const problems = ratios.flatMap((ratio) => {
    const frame = doc.aiPost?.frames[ratio];
    return frame ? placeParts(frame, ratio, content, look.hasLogo).problems : [];
  });
  const gave = (what: string) => problems.some((problem) => problem.includes(what));
  const part = gave("subline too long")
    ? { name: "subline", text: content.subhead, least: 12 }
    : gave("headline too long")
      ? { name: "headline", text: content.headline, least: 8 }
      : gave("button label too wide")
        ? { name: "button label", text: content.cta, least: 8 }
        : gave("badge too long") && content.badge
          ? { name: "badge", text: content.badge, least: 6 }
          : null;
  if (!part) return null;
  const length = Array.from(part.text).length;
  const target = Math.max(1, Math.min(length - 1, Math.max(part.least, Math.floor(length * 0.6))));
  return {
    area: "text_fit",
    problem: `The ${part.name} on the graphic is too long for its place: it would be drawn at the smallest size or cut short. Rewrite it in at most ${target} characters, keeping its meaning.`,
    fix: "rewrite_image_text",
  };
}

/**
 * Takes a layout no other post of the campaign has: the first free variant
 * (layouts.ts), held in post_variants.layout_key. Siblings are designed side
 * by side, so two can find the same free variant at once: the database's
 * unique index lets only one hold it, and the other reads what its siblings
 * hold now and moves on to the next.
 */
async function claimLayout(
  db: ServiceClient,
  row: PostRow,
  layout: Composition,
  material: LayoutMaterial,
  avoid: { campaignKeys: Set<string>; recentKeys: Set<string>; siblings: number },
  fits?: (layout: Composition) => boolean,
): Promise<Composition> {
  const campaign = new Set(avoid.campaignKeys);
  // Each retry walks the same variants again: their fit is worked out once.
  const known = new Map<string, boolean>();
  const fitsOnce =
    fits &&
    ((variant: Composition) => {
      const key = JSON.stringify(variant);
      let ok = known.get(key);
      if (ok === undefined) known.set(key, (ok = fits(variant)));
      return ok;
    });
  for (let attempt = 0; attempt < Math.max(CLAIM_TRIES, avoid.siblings + 1); attempt++) {
    const pick = makeLayoutUnique(layout, material, { campaign, recent: avoid.recentKeys }, fitsOnce);
    if (!pick.unique) break;
    const claimed = await db.from("post_variants").update({ layout_key: pick.key }).eq("id", row.id);
    if (!claimed.error) return pick.layout;
    if (claimed.error.code !== "23505") throw new Error(`Could not keep the post's layout: ${claimed.error.message}`);
    campaign.add(pick.key);
    for (const key of await heldKeys(db, row)) campaign.add(key);
  }
  // Every variant looked at is taken (or kept being taken): drawn as composed, without a claim.
  console.warn(`Layout for post ${row.id} repeats another of its campaign's`);
  const cleared = await db.from("post_variants").update({ layout_key: null }).eq("id", row.id);
  if (cleared.error) throw new Error(`Could not clear the post's layout: ${cleared.error.message}`);
  return fitLayout(layout, material);
}

/**
 * The post goes to review: drawn first, by the server (draw_post) with the
 * open page as its fallback, unless previews are skipped.
 */
async function toReview(db: ServiceClient, row: PostRow, from: ReviewState) {
  const fields: PostUpdate = { preview_token: null, preview_claimed_until: null };
  if (previewsSkipped()) {
    if (await transition(db, row, from, { ...fields, review_state: "reviewing" })) await queueReview(db, row);
    return;
  }
  if ((await transition(db, row, from, { ...fields, review_state: "awaiting_preview" })) && previewMode() === "server") await queueDraw(db, row);
}

/** How long a post waits for an open page to draw it before it is reviewed from its words and design alone. */
export const UNDRAWN_AFTER_MS = 20 * 60_000;

/**
 * Posts nobody has drawn for a while (the campaign page was closed) are
 * reviewed without images, so a campaign still finishes: the reviewer reads
 * the copy and the design description, and the rule checks run as always.
 * Returns how many were sent on.
 */
export async function reviewUndrawnPosts(db: ServiceClient, olderThanMs = UNDRAWN_AFTER_MS): Promise<number> {
  const before = new Date(Date.now() - olderThanMs).toISOString();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("post_variants")
    .select("*")
    .eq("review_state", "awaiting_preview")
    .lt("updated_at", before)
    .or(`preview_claimed_until.is.null,preview_claimed_until.lt.${now}`)
    .limit(50);
  if (error) throw new Error(`Could not read posts waiting to be drawn: ${error.message}`);
  let moved = 0;
  for (const row of data) {
    if (await transition(db, row, "awaiting_preview", { review_state: "reviewing", preview_token: null, preview_claimed_until: null })) {
      await queueReview(db, row);
      moved++;
    }
  }
  return moved;
}

/**
 * Asks the server to draw the post's previews. Best effort: if it cannot be
 * queued, the post waits for the open page (or the review without images), as
 * before server drawing, and never fails because of it.
 */
const queueDraw = (db: ServiceClient, row: PostRow) =>
  enqueue(db, row.workspace_id, "draw_post", { post_id: row.id, campaign_id: row.campaign_id }, `draw_post:${row.id}`).catch((error: unknown) => {
    console.warn(`draw_post not queued for ${row.id}: ${error instanceof Error ? error.message : String(error)}`);
  });
const queueReview = (db: ServiceClient, row: PostRow) =>
  enqueue(db, row.workspace_id, "review_post", { post_id: row.id, campaign_id: row.campaign_id }, `review_post:${row.id}`);
const queuePolish = (db: ServiceClient, row: PostRow) =>
  enqueue(db, row.workspace_id, "polish_post", { post_id: row.id, campaign_id: row.campaign_id }, `polish_post:${row.id}`);

/**
 * The offer the graphic's badge shows when the writer gave none: a cited
 * discount or price in the post's own words, picked as the graphic picks it
 * (lib/design/queries.ts).
 */
export async function offerBadge(db: ServiceClient, post: PostDraft): Promise<string | null> {
  const claims = post.claims.flatMap((claim) => (claim.factId ? [{ text: claim.text, factId: claim.factId }] : []));
  if (claims.length === 0) return null;
  const { data } = await db.from("facts").select("id, attribute, status").in("id", claims.map((claim) => claim.factId));
  const facts = new Map((data ?? []).map((fact) => [fact.id, { attribute: fact.attribute, status: fact.status }]));
  const slides = (post.slides ?? []).flatMap((slide) => [slide.headline ?? "", slide.body ?? ""]);
  return pickBadge(claims, facts, [post.headline, post.caption, post.cta, ...slides].join("\n"));
}

/** Whether a post has an offer to show (the badge slot): written for the graphic, or backed by a cited fact. */
async function hasOffer(db: ServiceClient, _row: PostRow, post: PostDraft): Promise<boolean> {
  if (post.imageText?.badge?.trim()) return true;
  return (await offerBadge(db, post)) !== null;
}

interface Designed {
  template: TemplateKey;
  art: ArtDirection;
  /** The post's photo: an offered one, its own illustration, or none. */
  photo: string | null;
  /** The layout the art director composed; absent, the template is drawn. */
  layout?: Composition;
}

/**
 * Saves a design choice: the template, art direction, layout and photo, with
 * its fingerprint. The layout is made the campaign's only one of its kind
 * first (claimLayout). Sibling posts are designed side by side, so the art's
 * repeat check runs once more after saving: a design saved meanwhile with the
 * same fingerprint has this one changed again.
 */
async function saveDesign(
  db: ServiceClient,
  row: PostRow,
  choice: Designed,
  rationale: string,
  hasLogo: boolean,
  look: EffectiveLook,
  /** Looks (lookKey) this design must not take: the one it replaces, when another arrangement was asked for. */
  avoidLooks: string[] = [],
) {
  const stored = await db.from("designs").select("scene, revision").eq("post_variant_id", row.id).maybeSingle();
  if (stored.error) throw new Error(`Could not read the design: ${stored.error.message}`);
  const avoid = await designsToAvoid(db, row);
  for (const key of avoidLooks) avoid.campaignKeys.add(key);
  const material: LayoutMaterial = { photo: choice.photo !== null, background: choice.art.background !== null };
  const previous = readDesign(stored.data?.scene, choice.template);
  const drawnLook = lookAsDrawn(look, hasLogo, choice.art, previous.logoScale);
  const badge = choice.layout ? await offerBadge(db, draftOf(row)) : null;
  const layout = choice.layout ? await claimLayout(db, row, choice.layout, material, avoid, fitsWords(row, choice.photo, badge, drawnLook)) : undefined;
  // A photo a typographic layout leaves out is not drawn, so its treatment makes no difference.
  const photoShown = choice.photo !== null && (!layout || layout.photo.placement !== "none");
  const drawn = { photo: photoShown || choice.art.background !== null, logo: hasLogo };
  // A composed layout plates its logo where the page would hide it (art.ts logoChip), so any mode shows it there.
  const allowed = (art: ArtDirection) => logoShows({ colors: look.colors, fonts: look.fonts, hasLogo, logoTone: look.logoTone, logoChip: layout !== undefined }, art.mode, art.accent);
  let unique = makeUnique(choice.template, choice.art, avoid.fingerprints, drawn, allowed, layout);
  if (!unique.unique) console.warn(`Design for post ${row.id} repeats an earlier one: every variant is taken`);
  let revision = stored.data?.revision ?? 0;
  const write = async (art: ArtDirection, fingerprint: string, exists: boolean) => {
    // The photo follows the post (asset_id); the document keeps no photo of its own.
    // The template stays as the fallback a person can switch to; without a layout it is what is drawn.
    const doc: DesignDoc = { ...previous, template: choice.template, art, ...(layout ? { layout } : {}) };
    delete doc.photo;
    if (!layout) delete doc.layout;
    // The art director's design is drawn from here on; a post made whole by the image model is added after, if it is.
    delete doc.aiPost;
    revision += 1;
    const saved = exists
      ? await db
          .from("designs")
          .update({ scene: doc as unknown as NonNullable<Json>, template_key: choice.template, fingerprint, revision, updated_at: new Date().toISOString() })
          .eq("post_variant_id", row.id)
      : await db.from("designs").insert({
          workspace_id: row.workspace_id,
          post_variant_id: row.id,
          scene: doc as unknown as NonNullable<Json>,
          template_key: choice.template,
          fingerprint,
        });
    if (saved.error) throw new Error(`Could not save the design: ${saved.error.message}`);
  };
  await write(unique.art, unique.fingerprint, stored.data !== null);

  // Only a design saved in the last few minutes can have raced this one.
  // The campaign's own posts share this design on purpose: their copies of it are no repeat.
  const [again, own] = await Promise.all([
    db
      .from("designs")
      .select("post_variant_id")
      .eq("workspace_id", row.workspace_id)
      .eq("fingerprint", unique.fingerprint)
      .neq("post_variant_id", row.id)
      .gte("updated_at", new Date(Date.now() - 10 * 60_000).toISOString())
      .limit(40),
    db.from("post_variants").select("id").eq("campaign_id", row.campaign_id),
  ]);
  if (again.error) throw new Error(`Could not check the design: ${again.error.message}`);
  if (own.error) throw new Error(`Could not read the campaign's posts: ${own.error.message}`);
  const ownIds = new Set(own.data.map((post) => post.id));
  if (again.data.some((design) => !ownIds.has(design.post_variant_id))) {
    const taken = new Set([...avoid.fingerprints, unique.fingerprint, ...(await designsToAvoid(db, row)).fingerprints]);
    unique = makeUnique(choice.template, unique.art, taken, drawn, allowed, layout);
    await write(unique.art, unique.fingerprint, true);
  }

  const post = await db
    .from("post_variants")
    .update({
      template_key: choice.template,
      asset_id: choice.photo,
      // A post drawn from its template holds no layout, so its siblings may use any.
      ...(layout ? {} : { layout_key: null }),
      // The graphic changed: the next review describes it.
      alt_text: null,
      review: { ...((row.review as Record<string, Json>) ?? {}), design: rationale.slice(0, 400) } as NonNullable<Json>,
    })
    .eq("id", row.id);
  if (post.error) throw new Error(`Could not save the post's design: ${post.error.message}`);
}

/** Time an illustration needs: an image model's call, with the design still to save after it. */
const ILLUSTRATION_MS = 40_000;
/** Kept back from the run's deadline for saving the illustration and the design. */
const SAVE_MS = 8_000;
const MAX_ILLUSTRATION_BYTES = 9 * 1024 * 1024;

/**
 * Makes the illustration the art director asked for and keeps it as the
 * post's own image: one file per post in the assets bucket, beside the
 * campaign's generated backgrounds, and an assets row tagged with its post so
 * it is offered to no other (lib/campaigns/context.ts) and swept once nothing
 * draws it (unused_backgrounds). Made again, it replaces the file in place.
 * Returns its id, or null when no image model is set up, it fails, or too
 * little of the run is left; the post never waits for one.
 */
async function illustrate(db: ServiceClient, row: PostRow, prompt: string, look: EffectiveLook, deadline: number | undefined): Promise<string | null> {
  if (!env().AI_MOCK && configuredChain("generate_illustration", "none").length === 0) return null;
  if (deadline !== undefined && deadline - Date.now() < ILLUSTRATION_MS) return null;
  try {
    const made = await makeIllustration(
      { workspaceId: row.workspace_id, prompt, colors: look.colors, mood: look.mood },
      { db, deadline: deadline === undefined ? undefined : deadline - SAVE_MS },
    );
    const bytes = made.images[0];
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_ILLUSTRATION_BYTES) return null;
    const extension = made.mediaType === "image/jpeg" ? "jpg" : made.mediaType === "image/webp" ? "webp" : "png";
    const path = `${row.workspace_id}/generated/${row.campaign_id}/post-${row.id}.${extension}`;
    const uploaded = await db.storage.from("assets").upload(path, bytes, { contentType: made.mediaType, upsert: true });
    if (uploaded.error) throw new Error(`Could not store the illustration: ${uploaded.error.message}`);
    const size = imageDimensions(bytes);
    const saved = await db
      .from("assets")
      .upsert(
        {
          workspace_id: row.workspace_id,
          source_id: null,
          bucket: "assets",
          storage_path: path,
          kind: "image",
          mime: made.mediaType,
          size_bytes: bytes.byteLength,
          width: size?.width ?? null,
          height: size?.height ?? null,
          // Read by the art director when the post is redesigned, so it knows what the picture shows.
          description: `Illustration made by AI for this post: ${prompt}`.slice(0, 300),
          tags: { role: "illustration", generated: true, campaign: row.campaign_id, post: row.id },
        },
        { onConflict: "bucket,storage_path" },
      )
      .select("id")
      .single();
    if (saved.error) throw new Error(`Could not save the illustration: ${saved.error.message}`);
    return saved.data.id;
  } catch (error) {
    console.warn(`No illustration for post ${row.id}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/**
 * The post's photo: the one the art director chose; else, when its layout
 * has a place for a photo and it asked for an illustration (no offered photo
 * fits), one made for this post. Without either the layout is drawn as a
 * typographic poster (saveDesign). A chosen photo read before cutouts existed
 * gets its cutout now, when it qualifies (never fails the design).
 */
async function pictureFor(
  db: ServiceClient,
  row: PostRow,
  choice: Designed & { illustration?: string | null },
  look: EffectiveLook,
  deadline: number | undefined,
): Promise<string | null> {
  if (choice.photo) {
    await ensureCutout(db, row.workspace_id, choice.photo);
    return choice.photo;
  }
  const prompt = choice.illustration?.trim();
  if (!prompt || !choice.layout || choice.layout.photo.placement === "none") return null;
  return illustrate(db, row, prompt, look, deadline);
}

async function designBrief(db: ServiceClient, campaign: CampaignRow, row: PostRow) {
  const { look, hasLogo } = await lookFor(db, row.workspace_id);
  const post = draftOf(row);
  const siblings = await db.from("post_variants").select("id").eq("campaign_id", campaign.id).eq("language", row.language).order("created_at");
  const index = Math.max(0, (siblings.data ?? []).findIndex((sibling) => sibling.id === row.id));
  const avoid = await designsToAvoid(db, row);
  return { look, hasLogo, post, index, avoid: avoid.described, avoidKeys: avoid.compositions, offer: await hasOffer(db, row, post) };
}

/** The art director's choice, or the offline stand-in's when no design model is set up at all. */
async function directDesign(db: ServiceClient, brief: DesignBrief, deadline?: number) {
  if (unconfigured("design_post", "none")) return sanitizeDesign(mockDesign(brief), brief);
  return directArt(brief, { db, deadline, ...testDeps });
}

/** How the reviewer is told about a post the image model made whole. */
export const AI_POST_DESCRIPTION =
  "A finished post made by the image model: its picture holds the product, the brand's colours and the idea; the app draws the post's own words, the logo, the button and the badge on it where the image model placed them.";

/**
 * The lead made whole by the image model and rebuilt as editable layers
 * (lib/jobs/handlers/ai-post.ts), on top of the art director's design just
 * saved: on success the design draws the AI-made post (DesignDoc.aiPost),
 * otherwise it stays the art director's. Every language's words are checked
 * against the places the image model chose, so the post looks the same on
 * every channel and in every language. Only a single image is made this way.
 */
async function designAsPost(
  db: ServiceClient,
  campaign: CampaignRow,
  row: PostRow,
  options: { photo: string | null; look: EffectiveLook; hasLogo: boolean; tries: number; notes: string[] },
  deadline: number | undefined,
) {
  if (!aiPostEnabled()) return;
  // Never what holds a campaign up: whatever goes wrong, the art director's design stays and the post goes on.
  try {
    await makeWhole(db, campaign, row, options, deadline);
  } catch (error) {
    console.warn(`Post ${row.id} keeps the art director's design: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function makeWhole(
  db: ServiceClient,
  campaign: CampaignRow,
  row: PostRow,
  options: { photo: string | null; look: EffectiveLook; hasLogo: boolean; tries: number; notes: string[] },
  deadline: number | undefined,
) {
  const stored = await db.from("designs").select("scene, template_key, revision").eq("post_variant_id", row.id).maybeSingle();
  if (stored.error) throw new Error(`Could not read the design: ${stored.error.message}`);
  if (!stored.data) return;
  const doc = readDesign(stored.data.scene, stored.data.template_key as TemplateKey);
  if (!doc.art) return;
  // The AI-made post is drawn in the brand's own fonts (as composeScene draws it), whatever pairing the layout picked.
  const drawn = { ...lookAsDrawn(options.look, options.hasLogo, doc.art, doc.logoScale), fonts: options.look.fonts };
  const lead = { ...row, asset_id: options.photo };
  const words = graphicWords(lead, options.photo, await offerBadge(db, draftOf(lead)), drawn, doc);
  if (words.kind !== "single") return;
  // The other posts show the same places with their own words (each language's), so theirs must fit too.
  const { data: posts, error } = await db.from("post_variants").select("*").eq("campaign_id", campaign.id).neq("id", row.id);
  if (error) throw new Error(`Could not read the campaign's posts: ${error.message}`);
  const contents = [words.content];
  for (const post of posts.filter(editable)) {
    const theirs = graphicWords(post, options.photo, await offerBadge(db, draftOf(post)), drawn);
    if (theirs.kind === "single") contents.push(theirs.content);
  }
  const draft = draftOf(row);
  const concept = draft.concept;
  // The art director's own design at each size, with the lead's words and the brand as the layout draws it: the
  // places the scene is made for. A person's edits and an earlier AI-made post are left out.
  const layoutDoc: DesignDoc = { ...doc, frames: {} };
  delete layoutDoc.aiPost;
  const layoutInputs = (cutout: boolean): DesignInputs => ({
    ...words.inputs,
    brand: { colors: options.look.colors, fonts: options.look.fonts, hasLogo: options.hasLogo, logoTone: options.look.logoTone ?? null },
    ...(cutout && options.photo ? { photoCutouts: { [options.photo]: true } } : {}),
  });
  const layoutAt = (ratio: Ratio, cutout: boolean) => {
    try {
      return composeScene(layoutDoc, layoutInputs(cutout), 0, ratio);
    } catch {
      return null;
    }
  };
  const made = await makeAiPost(
    db,
    {
      campaign,
      lead,
      drawn,
      look: options.look,
      photo: options.photo,
      contents,
      idea: concept?.visual || concept?.angle || words.content.headline,
      caption: draft.caption,
      concept: concept ? { angle: concept.angle, hook: concept.hook, visual: concept.visual } : null,
      // What the post states from the business's confirmed facts, for the brief.
      facts: draft.claims.filter((claim) => claim.factId).map((claim) => claim.text),
      layoutAt,
      tries: options.tries,
      notes: options.notes,
    },
    testDeps,
    deadline,
  );
  if ("reason" in made) {
    console.warn(`Post ${row.id} keeps the art director's design: ${made.reason}`);
    // Kept with the AI calls (never shown to people), so why a post fell back can be looked up afterwards.
    // Only when it was tried: switched off, nothing was attempted.
    if (!made.reason.startsWith("not switched on")) {
      await db
        .from("ai_calls")
        .insert({ workspace_id: campaign.workspace_id, task: "ai_post", provider: "app", model: "fallback", status: "error", latency_ms: 0, error: made.reason.slice(0, 500) })
        .then(({ error }) => error && console.warn(`Could not note why post ${row.id} fell back: ${error.message}`));
    }
    return;
  }
  const saved = await db
    .from("designs")
    .update({ scene: { ...doc, aiPost: made.aiPost } as unknown as NonNullable<Json>, revision: stored.data.revision + 1, updated_at: new Date().toISOString() })
    .eq("post_variant_id", row.id)
    .eq("revision", stored.data.revision)
    .select("post_variant_id");
  if (saved.error) throw new Error(`Could not save the AI-made post: ${saved.error.message}`);
  // The design changed meanwhile (a run again saved its own): that one stands.
  if (saved.data.length === 0) return;
  const current = await db.from("post_variants").select("review").eq("id", row.id).single();
  if (current.error) throw new Error(`Could not read the post: ${current.error.message}`);
  const review = { ...((current.data.review as Record<string, Json>) ?? {}), design: AI_POST_DESCRIPTION };
  const post = await db.from("post_variants").update({ review: review as NonNullable<Json> }).eq("id", row.id);
  if (post.error) throw new Error(`Could not save the post's design: ${post.error.message}`);
}

/**
 * The art director designs one post: template, colours, fonts, decoration,
 * photo and logo place, different from the brand's other designs.
 */
export async function designPostJob({ db, job, deadline }: JobContext) {
  const { post_id, campaign_id } = PostPayload.parse(job.payload);
  const [campaign, row] = await Promise.all([loadCampaign(db, job.workspace_id, campaign_id), loadPost(db, job.workspace_id, post_id)]);
  if (!campaign || !row) return;
  // Run again after it sent the post to review: the review is queued again.
  if (row.review_state === "reviewing" && previewsSkipped()) {
    await queueReview(db, row);
    return;
  }
  // ...or to be drawn.
  if (row.review_state === "awaiting_preview" && previewMode() === "server") {
    await queueDraw(db, row);
    return;
  }
  if (row.review_state !== "designing") return;
  if (!editable(row)) {
    await showAsIs(db, campaign, row, "designing");
    return;
  }
  // One campaign, one look: the campaign's first post is designed, and every
  // other post takes its layout, colours and photo, drawn at its own sizes.
  const lead = await designLead(db, campaign, row);
  // The first post hands its design on to the others the moment it is done (shareWithFollowers).
  if (lead === "wait") return;
  if (lead) {
    // No model was needed: a post that waited for one is going again.
    await resume(db, campaign, row);
    await shareDesign(db, row, lead.row, lead.doc, lead.template);
    await toReview(db, row, "designing");
    await refreshStage(db, campaign);
    return;
  }
  // The lead made whole by the image model needs the art director's design and its own time after it: with less
  // left in this run, it waits for the start of the next, rather than falling back for time.
  if (firstDesignWaits(deadline)) throw new RetryLaterError("The lead is designed in a run with the time for its AI-made post", 5);
  // Read for this post, so a run again can keep the illustration it made.
  const context = await savedContext(db, campaign, { post: row.id });
  const brief = await designBrief(db, campaign, row);
  const request: DesignBrief = {
    post: brief.post,
    index: brief.index,
    context,
    look: brief.look,
    hasLogo: brief.hasLogo,
    hasOffer: brief.offer,
    avoid: brief.avoid,
    avoidKeys: brief.avoidKeys,
  };
  const choice = await directDesign(db, request, deadline);
  await resume(db, campaign, row);
  const photo = await pictureFor(db, row, choice, brief.look, deadline);
  await saveDesign(db, row, { ...choice, photo }, choice.rationale, brief.hasLogo, brief.look);
  // The art director's design is saved: the image model may now make the post whole, or leave it as it is.
  await designAsPost(db, campaign, row, { photo, look: brief.look, hasLogo: brief.hasLogo, tries: 1, notes: [] }, deadline);
  await toReview(db, row, "designing");
  await shareWithFollowers(db, campaign, row);
  await refreshStage(db, campaign);
}

/** States a post that was designed can be in: it takes the lead's design again from any of them. */
const DESIGNED_STATES: readonly ReviewState[] = ["designing", "awaiting_preview", "reviewing", "fixing", "passed", "attention"];

/**
 * The lead's design reaches every other post of the campaign that a person
 * can still change: one waiting to be designed takes it now, rather than when
 * its own job comes round, and one designed already (the lead was designed
 * again: a review's fix, or a person's adjustment) takes the new design and
 * goes back to be drawn and reviewed. Posts not released to the designer yet
 * take it when they are.
 */
async function shareWithFollowers(db: ServiceClient, campaign: CampaignRow, leadRow: PostRow) {
  const found = await findLead(db, campaign);
  if (!found.lead || found.lead.id !== leadRow.id) return;
  const doc = found.docs.get(found.lead.id);
  if (!doc?.art) return;
  for (const row of found.posts) {
    if (row.id === found.lead.id || !editable(row) || !DESIGNED_STATES.includes(row.review_state as ReviewState)) continue;
    if (row.review_state === "designing") await resume(db, campaign, row);
    await shareDesign(db, row, found.lead, doc, doc.template);
    await toReview(db, row, row.review_state as ReviewState);
  }
}

type LeadCandidate = Pick<PostRow, "id" | "language" | "channel" | "status" | "review_state" | "error_code" | "updated_at">;

/** How long a lead may sit with an error before the next post takes its place. */
const LEAD_STALLED_MS = 3 * 60 * 1000;

/**
 * The post whose design every other post of the campaign takes: the first
 * language's first channel, among the posts a person can still change. A
 * post that will never be designed (shown as it is, or stuck with an error
 * for a while) is passed over for the next, so the campaign still has one
 * design rather than one per post. `designed` holds the posts with an art
 * director's design.
 */
export function leadOf<T extends LeadCandidate>(
  campaign: Pick<CampaignRow, "languages" | "channels">,
  posts: readonly T[],
  designed: ReadonlySet<string>,
  now = Date.now(),
): T | null {
  const order = (post: T) => campaign.languages.indexOf(post.language) * 100 + (campaign.channels as string[]).indexOf(post.channel);
  const live = (post: T) =>
    (post.status === "draft" || post.status === "changes_requested") &&
    !(settled(post.review_state) && !designed.has(post.id)) &&
    !(post.error_code && (post.review_state === "written" || post.review_state === "designing") && Date.parse(post.updated_at) < now - LEAD_STALLED_MS);
  return [...posts].sort((a, b) => order(a) - order(b)).find(live) ?? null;
}

/** The campaign's posts, their designs, and its lead (leadOf). */
async function findLead(db: ServiceClient, campaign: CampaignRow): Promise<{ lead: PostRow | null; posts: PostRow[]; docs: Map<string, DesignDoc> }> {
  const { data: posts, error } = await db.from("post_variants").select("*").eq("campaign_id", campaign.id);
  if (error) throw new Error(`Could not read the campaign's posts: ${error.message}`);
  const designs = posts.length
    ? await db.from("designs").select("post_variant_id, scene, template_key").in("post_variant_id", posts.map((post) => post.id))
    : { data: [], error: null };
  if (designs.error) throw new Error(`Could not read the campaign's designs: ${designs.error.message}`);
  const docs = new Map(designs.data.map((design) => [design.post_variant_id, docOf(design)]));
  const designed = new Set([...docs].flatMap(([id, doc]) => (doc.art ? [id] : [])));
  return { lead: leadOf(campaign, posts, designed), posts, docs };
}

/**
 * The post whose design this one takes (leadOf). Null when this post is it;
 * "wait" while the lead is still being designed.
 */
async function designLead(
  db: ServiceClient,
  campaign: CampaignRow,
  row: PostRow,
): Promise<{ row: PostRow; doc: DesignDoc; template: TemplateKey } | "wait" | null> {
  const { lead, docs } = await findLead(db, campaign);
  if (!lead || lead.id === row.id) return null;
  const doc = docs.get(lead.id);
  // The art director's design is in place once the lead moved past designing.
  if (doc?.art && !["written", "designing"].includes(lead.review_state)) return { row: lead, doc, template: doc.template };
  return "wait";
}

/**
 * A follower is never designed on its own: what its review found wrong with
 * the design goes to the lead, which is designed again (and every post takes
 * the new design). Only a lead that is shown and has design rounds left takes
 * them, each hand-off counting as one of its rounds, so the lead and its
 * followers can never pass problems back and forth for ever.
 */
async function handToLead(db: ServiceClient, lead: PostRow, from: PostRow, issues: ReviewIssue[]): Promise<boolean> {
  if (issues.length === 0 || !editable(lead) || !settled(lead.review_state) || lead.review_round >= limits.review.designRounds) return false;
  const where = `On the ${from.channel} post${from.language !== lead.language ? ` (${from.language})` : ""}, drawn at its own size`;
  const handed = issues.slice(0, 6).map((issue) => ({ ...issue, problem: `${where}: ${issue.problem}` }));
  const review = { ...((lead.review as Record<string, Json>) ?? {}), issues: handed as unknown as Json } as NonNullable<Json>;
  const moved = await transition(db, lead, lead.review_state as ReviewState, { review_state: "fixing", review_round: lead.review_round + 1, review });
  if (moved) await queuePolish(db, lead);
  return moved;
}

/** This post takes the lead's design: its template, art direction, layout, logo size and photo. */
async function shareDesign(db: ServiceClient, row: PostRow, lead: PostRow, leadDoc: DesignDoc, template: TemplateKey) {
  const stored = await db.from("designs").select("scene, revision").eq("post_variant_id", row.id).maybeSingle();
  if (stored.error) throw new Error(`Could not read the design: ${stored.error.message}`);
  const previous = readDesign(stored.data?.scene, template);
  const doc: DesignDoc = {
    ...previous,
    template,
    ...(leadDoc.art ? { art: leadDoc.art } : {}),
    ...(leadDoc.layout ? { layout: leadDoc.layout } : {}),
    ...(leadDoc.logoScale ? { logoScale: leadDoc.logoScale } : {}),
    // The same plates and places: each post draws its own words on them.
    ...(leadDoc.aiPost ? { aiPost: leadDoc.aiPost } : {}),
  };
  delete doc.photo;
  if (!leadDoc.layout) delete doc.layout;
  if (!leadDoc.logoScale) delete doc.logoScale;
  if (!leadDoc.aiPost) delete doc.aiPost;
  const lookup = await db.from("designs").select("fingerprint").eq("post_variant_id", lead.id).maybeSingle();
  const fingerprint = lookup.data?.fingerprint ?? null;
  const saved = stored.data
    ? await db
        .from("designs")
        .update({ scene: doc as unknown as NonNullable<Json>, template_key: template, fingerprint, revision: (stored.data.revision ?? 0) + 1, updated_at: new Date().toISOString() })
        .eq("post_variant_id", row.id)
    : await db.from("designs").insert({ workspace_id: row.workspace_id, post_variant_id: row.id, scene: doc as unknown as NonNullable<Json>, template_key: template, fingerprint });
  if (saved.error) throw new Error(`Could not save the shared design: ${saved.error.message}`);
  const post = await db
    .from("post_variants")
    .update({
      template_key: template,
      asset_id: lead.asset_id,
      // Only the lead holds the campaign's layout key.
      layout_key: null,
      alt_text: null,
      review: { ...((row.review as Record<string, Json>) ?? {}), design: "The campaign's shared design." } as NonNullable<Json>,
    })
    .eq("id", row.id);
  if (post.error) throw new Error(`Could not save the post's design: ${post.error.message}`);
}

/** What the deterministic checks found, as review problems. */
async function checkFindings(db: ServiceClient, row: PostRow): Promise<ReviewInput["found"]> {
  const { data, error } = await db.from("flags").select("kind, field, detail").eq("post_variant_id", row.id).eq("status", "open");
  if (error) throw new Error(`Could not read flags: ${error.message}`);
  const quoted = (field: string) => (field.length > 120 ? `${field.slice(0, 120)}…` : field);
  return data.flatMap((flag): ReviewInput["found"] => {
    switch (flag.kind) {
      case "unverified_claim":
        // A sentence the check before design left for a person (or a person
        // kept) is theirs to decide: rewriting it again here would only loop.
        if ((flag.detail as { kind?: unknown } | null)?.kind === "statement") return [];
        return [{ area: "facts", problem: `It states "${quoted(flag.field)}", which no fact backs. Remove it or use a confirmed value.`, fix: "rewrite_copy" }];
      case "excluded_detail":
        return [{ area: "excluded", problem: `It mentions "${quoted(flag.field)}", which the owner chose to leave out. Remove it.`, fix: "rewrite_copy" }];
      case "over_limit":
        return [{ area: "copy", problem: `The ${flag.field} is too long for the channel. Shorten it.`, fix: "rewrite_copy" }];
      case "missing_fact":
        return [{ area: "facts", problem: `A detail nobody has supplied yet: ${flag.field.replace(/_/g, " ")}.`, fix: "needs_person" }];
      default:
        return [];
    }
  });
}

/** The graphic as the open page drew it, from the previews bucket. */
async function previewImages(db: ServiceClient, row: PostRow, preview: string | undefined) {
  if (!preview) return { images: [] as ReviewInput["images"], paths: [] as string[] };
  const folder = `${row.workspace_id}/${row.id}/${preview}`;
  const listed = await db.storage.from("previews").list(folder, { limit: 20 });
  if (listed.error) throw new Error(`Could not list the previews: ${listed.error.message}`);
  const names = (listed.data ?? []).map((file) => file.name).filter((name) => /^\d{1,2}-(1x1|4x5|1\.91x1|9x16)\.jpg$/.test(name)).sort();
  const images: ReviewInput["images"] = [];
  for (const name of names.slice(0, 6)) {
    const file = await db.storage.from("previews").download(`${folder}/${name}`);
    if (file.error || !file.data) continue;
    images.push({ ratio: name.replace(/^\d+-/, "").replace(".jpg", "").replace("x", ":"), bytes: new Uint8Array(await file.data.arrayBuffer()) });
  }
  return { images, paths: names.map((name) => `${folder}/${name}`) };
}

/** The campaign's other posts in this language, each with its design, so the reviewer can judge variety. */
async function otherPosts(db: ServiceClient, row: PostRow): Promise<string[]> {
  const { data } = await db
    .from("post_variants")
    .select("id, channel, headline, image_text")
    .eq("campaign_id", row.campaign_id)
    .eq("language", row.language)
    .neq("id", row.id);
  const posts = data ?? [];
  const designs = posts.length
    ? ((await db.from("designs").select("post_variant_id, template_key, scene").in("post_variant_id", posts.map((post) => post.id))).data ?? [])
    : [];
  const designOf = new Map(designs.map((design) => [design.post_variant_id, describedRow({ ...design, fingerprint: null })]));
  return posts.map((post) => {
    const text = post.image_text as { headline?: string } | null;
    const design = designOf.get(post.id);
    return `${post.channel}: ${text?.headline || post.headline}${design ? ` (${design})` : ""}`;
  });
}

/**
 * What the review could not fix is said once, in the review's own short note
 * on the post (its summary), not as a list of flags that hold approval back.
 * Flags an earlier version of the pipeline opened are closed.
 */
async function clearReviewFlags(db: ServiceClient, row: PostRow) {
  const { error } = await db.from("flags").delete().eq("post_variant_id", row.id).eq("kind", "review_issue").eq("status", "open");
  if (error) throw new Error(`Could not clear review flags: ${error.message}`);
}

/** post_variants.review holds at most 32000 bytes; the record is kept well inside it. */
const REVIEW_BYTES = 24_000;

/**
 * The review as stored. Major problems come first, and the least important
 * are left out when the record would not fit (a long review in Korean, say),
 * so saving it can never fail for good.
 */
export function reviewRecord(
  verdict: ReviewVerdict,
  round: number,
  row: Pick<PostRow, "review">,
  images: number,
  by: "model" | "offline" = "model",
): NonNullable<Json> {
  const issues = [...verdict.issues].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "major" ? -1 : 1));
  const record = (kept: ReviewIssue[]) => ({
    ...((row.review as Record<string, Json>) ?? {}),
    score: verdict.score,
    issues: kept as unknown as Json,
    summary: verdict.summary.slice(0, 400),
    round,
    images,
    // Whether a model reviewed the post or the offline stand-in did, so the page never calls a rule check an AI review.
    by,
    at: new Date().toISOString(),
  });
  let kept = issues;
  while (kept.length > 0 && Buffer.byteLength(JSON.stringify(record(kept))) > REVIEW_BYTES) kept = kept.slice(0, -1);
  return record(kept);
}

/** How long a review waits for its post's check (or the automatic shortening) before showing the post as it is. */
const CHECK_WAIT_LIMIT_MS = 10 * 60_000;

/**
 * The review waits for the post's check, a little longer each time (a check
 * takes a second or two; the automatic shortening, a writing call), and gives
 * up after CHECK_WAIT_LIMIT_MS: the post is then shown for a person to look at.
 */
async function waitForCheck(db: ServiceClient, job: JobContext["job"], since: string | undefined, campaign: CampaignRow, row: PostRow) {
  const began = since ? Date.parse(since) : Date.now();
  const waited = Date.now() - began;
  if (waited > CHECK_WAIT_LIMIT_MS) {
    await showAsIs(db, campaign, row, "reviewing");
    return;
  }
  if (!since) {
    // Kept on the job, unless the job was asked for again meanwhile (new previews): that run starts afresh.
    await db
      .from("jobs")
      .update({ payload: { ...(job.payload as Record<string, Json>), waiting_since: new Date(began).toISOString() } })
      .eq("id", job.id)
      .eq("rerun", false);
  }
  throw new RetryLaterError("Waiting for the post's check", Math.min(60, Math.max(3, Math.round(waited / 2000))));
}

/** The reviewer's verdict, or the offline stand-in's when no review model is set up at all. */
function review(db: ServiceClient, input: ReviewInput, deadline?: number) {
  if (unconfigured("review_post", input.images.length ? "image" : "none")) return Promise.resolve(mockReview(input));
  return reviewPost(input, { db, deadline, ...testDeps });
}

/**
 * The reviewer reads the post and its graphic. A post that passes is shown;
 * one that does not is polished, up to the round limit; after that, or when
 * only a person can fix it, it is shown with what is left flagged.
 */
export async function reviewPostJob({ db, job, deadline }: JobContext) {
  const payload = ReviewPayload.parse(job.payload);
  const [campaign, row] = await Promise.all([loadCampaign(db, job.workspace_id, payload.campaign_id), loadPost(db, job.workspace_id, payload.post_id)]);
  if (!campaign || !row) return;
  // A failed campaign is started again from the beginning (Retry), which replaces its posts.
  if (campaign.status === "failed") return;
  // Run again after it moved the post on: what it left is finished.
  if (row.review_state === "fixing") {
    await queuePolish(db, row);
    return;
  }
  if (settled(row.review_state)) {
    await refreshStage(db, campaign);
    await finishCampaign(db, campaign);
    return;
  }
  if (row.review_state !== "reviewing") return;
  if (!editable(row)) {
    await showAsIs(db, campaign, row, "reviewing");
    return;
  }
  // The deterministic check runs first, so its findings are part of the review.
  if (!row.checked_at || row.busy) {
    await waitForCheck(db, job, payload.waiting_since, campaign, row);
    return;
  }

  const context = await savedContext(db, campaign);
  const { look, hasLogo } = await lookFor(db, row.workspace_id);
  const design = await db.from("designs").select("scene, template_key").eq("post_variant_id", row.id).maybeSingle();
  if (design.error) throw new Error(`Could not read the design: ${design.error.message}`);
  const doc = readDesign(design.data?.scene, (design.data?.template_key ?? "announcement") as TemplateKey);
  const { images, paths } = await previewImages(db, row, payload.preview);
  const drawnLook = lookAsDrawn(look, hasLogo, doc.art, doc.logoScale);
  const fit = doc.aiPost
    ? aiPostFitFinding(row, row.asset_id, await offerBadge(db, draftOf(row)), drawnLook, doc)
    : doc.layout
      ? fitFinding(row, row.asset_id, await offerBadge(db, draftOf(row)), drawnLook, doc.layout, doc)
      : null;
  const found = [...(await checkFindings(db, row)), ...(fit ? [fit] : [])];
  // Built apart from the call, so the logo flag reaches the reviewer however ReviewInput is typed.
  const input = {
    post: draftOf(row),
    context,
    look,
    hasLogo,
    // A post the image model made is judged as drawn: its layout is the picture's, not a composition.
    design: doc.aiPost ? AI_POST_DESCRIPTION : describeDesign(doc.template, doc.art, doc.layout),
    layout: doc.aiPost ? null : (doc.layout ?? null),
    // A campaign's posts share one look on purpose; variety is between campaigns.
    otherLayouts: [],
    found,
    others: await otherPosts(db, row),
    images,
  };
  const verdict = await review(db, input, deadline);
  await resume(db, campaign, row);
  // The checks' own problems always count, whatever the reviewer said.
  const issues: ReviewIssue[] = [
    ...verdict.issues,
    ...found
      .filter((item) => !verdict.issues.some((issue) => issue.problem === item.problem))
      .map((item) => ({ area: item.area, severity: "major" as const, problem: item.problem, fix: item.fix, instruction: item.problem })),
  ];
  const full: ReviewVerdict = { ...verdict, issues };
  // The description of the graphic is kept only if it says no more than the post does.
  const altText = checkedAltText(verdict.altText, copyFields(row, typedText(design.data?.scene)), context.excluded, row.language);

  const round = row.review_round;
  const offline = env().AI_MOCK || unconfigured("review_post", images.length ? "image" : "none");
  const record = reviewRecord(full, round, row, images.length, offline ? "offline" : "model");
  // A follower's design is the lead's: what is wrong with it is the lead's to fix, never this post's.
  const { lead } = await findLead(db, campaign);
  const follower = lead !== null && lead.id !== row.id;
  const forLead = follower ? issues.filter((issue) => DESIGN_FIXES.has(issue.fix)) : [];
  const fixable = issues.filter((issue) => issue.fix !== "needs_person" && !(follower && DESIGN_FIXES.has(issue.fix)));
  const now = new Date().toISOString();
  const passed = passes(full, limits.review.passScore);
  if (passed) {
    if (await transition(db, row, "reviewing", { review_state: "passed", review: record, alt_text: altText, revealed_at: now })) {
      await db.from("flags").delete().eq("post_variant_id", row.id).eq("kind", "review_issue").eq("status", "open");
    }
  } else if (round < (fixable.length > 0 && fixable.every((issue) => DESIGN_FIXES.has(issue.fix)) ? limits.review.designRounds : limits.review.maxRounds) && fixable.length > 0) {
    if (await transition(db, row, "reviewing", { review_state: "fixing", review_round: round + 1, review: record, alt_text: altText })) {
      await queuePolish(db, row);
    }
  } else if (
    // Out of rounds (or nothing the AI can fix): the best version is shown as it is, quietly. What the
    // reviewer still found stays in post_variants.review for us; it is never a note to the person.
    await transition(db, row, "reviewing", { review_state: "passed", review: { ...(record as Record<string, Json>), unresolved: true }, alt_text: altText, revealed_at: now })
  ) {
    await clearReviewFlags(db, row);
  }
  // A follower that passed has nothing for the lead: only problems that kept it from passing are handed on.
  if (lead && forLead.length && !passed) await handToLead(db, lead, row, forLead);
  // Only once the verdict is saved: a review run again still has its images.
  if (paths.length) await db.storage.from("previews").remove(paths);
  await refreshStage(db, campaign);
  await finishCampaign(db, campaign);
}

const TEXT_FIXES = new Set<FixKind>(["rewrite_copy", "rewrite_image_text"]);
const DESIGN_FIXES = new Set<FixKind>(["redesign", "swap_photo"]);


/**
 * Saves a rewrite of a post's words (the writer's polish) and has it checked
 * again: the old copy's claim, limit and left-out flags no longer apply. Only
 * while the post is still `from` (and, for `busy`, still marked busy), so a
 * person's change meanwhile wins. The saved post, or null when it moved on.
 */
async function saveRewrite(
  db: ServiceClient,
  row: PostRow,
  polished: PostDraft,
  from: ReviewState,
  extra: PostUpdate = {},
  busy?: boolean,
): Promise<PostRow | null> {
  let update = db
    .from("post_variants")
    .update({
      format: polished.format,
      headline: polished.headline,
      caption: polished.caption,
      cta: polished.cta,
      link: polished.link,
      hashtags: polished.hashtags,
      slides: (polished.slides ?? []) as NonNullable<Json>,
      claims: polished.claims as NonNullable<Json>,
      concept: (polished.concept ?? row.concept) as NonNullable<Json>,
      image_text: (polished.imageText ?? row.image_text) as NonNullable<Json>,
      alt_text: null,
      checked_at: null,
      ...extra,
    })
    .eq("id", row.id)
    .eq("review_state", from);
  if (busy !== undefined) update = update.eq("busy", busy);
  const updated = await update.select("*");
  if (updated.error) throw new Error(`Could not save the polished post: ${updated.error.message}`);
  if (!updated.data.length) return null;
  await db.from("flags").delete().eq("post_variant_id", row.id).eq("status", "open").in("kind", ["unverified_claim", "over_limit", "excluded_detail"]);
  await enqueue(db, row.workspace_id, "check_post", { post_id: row.id, campaign_id: row.campaign_id }, `check_post:${row.id}`);
  return updated.data[0]!;
}

/** The design a redesign replaces, as the art director is shown it. */
function previousDesign(doc: DesignDoc, row: PostRow): NonNullable<DesignBrief["redesign"]>["previous"] {
  return {
    template: (TEMPLATE_KEYS as readonly string[]).includes(doc.template) ? doc.template : "announcement",
    art: doc.art ?? { mode: "light", accent: "accent", fonts: "brand", decor: "minimal", seed: 0, mirror: false, photo: "natural", logo: "auto", background: null, extras: [] },
    photo: row.asset_id,
    ...(doc.layout ? { layout: doc.layout } : {}),
  };
}

const ANOTHER_ARRANGEMENT = "Use a clearly different arrangement from the current design: put the photo somewhere else or in another frame, and move the words.";

/**
 * The lead is designed again by the art director, with `notes` and the
 * design it replaces. `round` picks how far it may go: from 2 another photo,
 * from 3 another arrangement (whose look the new design may not take). The
 * post's state is left as it is; its followers take the new design after.
 */
async function redesign(
  db: ServiceClient,
  campaign: CampaignRow,
  row: PostRow,
  notes: string[],
  round: number,
  deadline: number | undefined,
  options: { swapPhoto?: boolean; arrangementOnly?: boolean } = {},
) {
  const design = await db.from("designs").select("scene, template_key").eq("post_variant_id", row.id).maybeSingle();
  if (design.error) throw new Error(`Could not read the design: ${design.error.message}`);
  const doc = readDesign(design.data?.scene, (design.data?.template_key ?? "announcement") as TemplateKey);
  // Read for this post, so a redesign may keep the illustration made for it.
  const context = await savedContext(db, campaign, { post: row.id });
  const brief = await designBrief(db, campaign, row);
  // Each round tries something else: first the same photo laid out anew;
  // from the second round (or when the reviewer asked for another photo),
  // a photo not tried yet, or an illustration when none is left; from the
  // third, a clearly different arrangement too.
  const stored = ((row.review as Record<string, Json> | null) ?? {}) as { tried?: { photos?: string[] } };
  const tried = [...new Set([...(stored.tried?.photos ?? []), ...(row.asset_id ? [row.asset_id] : [])])];
  // A person asking for another arrangement keeps the photo; a review round past the first tries another.
  const newPhoto = !options.arrangementOnly && (round >= 2 || Boolean(options.swapPhoto));
  const photos = newPhoto ? context.assets.filter((asset) => !tried.includes(asset.id)) : context.assets;
  const arrangement = options.arrangementOnly || round >= 3;
  const all = [
    ...notes,
    ...(newPhoto && row.asset_id ? ["Use another photo than the current one (or none, and an illustration in its place)."] : []),
    ...(arrangement && !notes.includes(ANOTHER_ARRANGEMENT) ? [ANOTHER_ARRANGEMENT] : []),
  ];
  const current = { ...row, review: { ...stored, tried: { photos: tried } } as NonNullable<Json> };
  // A review's fixes to a post the image model made are made on that post: it is made once more with what was
  // asked (in a run with the time for it), and otherwise kept as it is. It is never swapped for the art
  // director's layout. A person asking for another layout or photo still gets the art director's new design.
  if (doc.aiPost && !options.arrangementOnly && !options.swapPhoto) {
    if (doc.aiPost.tries < AI_POST_TRIES && aiPostEnabled()) {
      if (deadline !== undefined && deadline - Date.now() < AI_POST_MIN_MS) throw new RetryLaterError("The AI-made post is redesigned in a run with the time for it", 5);
      await resume(db, campaign, current);
      await designAsPost(db, campaign, current, { photo: row.asset_id, look: brief.look, hasLogo: brief.hasLogo, tries: doc.aiPost.tries + 1, notes: all }, deadline);
    } else {
      await resume(db, campaign, current);
    }
    return;
  }
  // A person asking for another arrangement keeps the picture they have: only it is offered, and a layout
  // with no place for a picture is asked for again (a few times) before it is taken.
  const keep = options.arrangementOnly && row.asset_id ? photos.filter((asset) => asset.id === row.asset_id) : [];
  const ask = (attempt: number) =>
    directDesign(
      db,
      {
        post: brief.post,
        // Another round, another starting point for the offline art director too.
        index: brief.index + round + attempt,
        context: { ...context, assets: keep.length ? keep : photos },
        look: brief.look,
        hasLogo: brief.hasLogo,
        hasOffer: brief.offer,
        avoid: brief.avoid,
        avoidKeys: [...(brief.avoidKeys ?? []), ...(arrangement && doc.layout ? [compositionKey(doc.layout)] : [])],
        // The layout it is replacing goes with it, so the art director can change what was named and keep the rest.
        redesign: { notes: keep.length ? [...all, "Keep the current photo."] : all, previous: previousDesign(doc, row) },
      },
      deadline,
    );
  let choice = await ask(0);
  for (let attempt = 1; keep.length && attempt < 3 && choice.layout?.photo.placement === "none"; attempt++) choice = await ask(attempt);
  if (keep.length && choice.layout && choice.layout.photo.placement !== "none") choice = { ...choice, photo: keep[0]!.id };
  await resume(db, campaign, current);
  const photo = await pictureFor(db, current, choice, brief.look, deadline);
  await saveDesign(db, current, { ...choice, photo }, choice.rationale, brief.hasLogo, brief.look, arrangement && doc.layout ? [lookKey(doc.layout)] : []);
  // A post the image model made is made once more, with what was asked; after that (or if it fails) the art
  // director's new design is drawn. Each try is one of the post's design rounds, so the review's cap holds.
  if (doc.aiPost && doc.aiPost.tries < AI_POST_TRIES) {
    await designAsPost(db, campaign, current, { photo, look: brief.look, hasLogo: brief.hasLogo, tries: doc.aiPost.tries + 1, notes: all }, deadline);
  }
}

/**
 * Fixes what the review found: the words through the writer, the design
 * through the art director. Then the post is checked and reviewed again.
 *
 * Words and design are fixed in runs of their own (the job queues itself
 * again for the design), so one run never chains two long AI calls past the
 * tick's limit. The issues a run fixed leave the stored review, so a run
 * again does not fix them twice.
 *
 * Only the campaign's lead is ever designed again: a follower's design
 * problems go to the lead (handToLead), and a follower takes the lead's
 * design afresh instead. A lead designed again hands the new design to every
 * follower, which goes back to be drawn and reviewed.
 */
export async function polishPostJob({ db, job, deadline }: JobContext) {
  const { post_id, campaign_id } = PostPayload.parse(job.payload);
  const [campaign, row] = await Promise.all([loadCampaign(db, job.workspace_id, campaign_id), loadPost(db, job.workspace_id, post_id)]);
  if (!campaign || !row || row.review_state !== "fixing") return;
  if (!editable(row)) {
    await showAsIs(db, campaign, row, "fixing");
    return;
  }
  const stored = (row.review as { issues?: unknown }) ?? {};
  const issues = ((Array.isArray(stored.issues) ? stored.issues : []) as ReviewIssue[]).filter((issue) => issue.fix !== "needs_person");
  const problems = (kinds: Set<FixKind>) =>
    issues.filter((issue) => kinds.has(issue.fix)).map((issue) => `${issue.area}: ${issue.problem}${issue.instruction ? ` Fix: ${issue.instruction}` : ""}`);
  const withoutFixed = (kinds: Set<FixKind>) =>
    ({
      ...((row.review as Record<string, Json>) ?? {}),
      issues: (Array.isArray(stored.issues) ? stored.issues : []).filter((issue) => !kinds.has((issue as ReviewIssue).fix)) as Json,
    }) as NonNullable<Json>;

  const textProblems = problems(TEXT_FIXES);
  const designProblems = problems(DESIGN_FIXES);
  let current = row;
  if (textProblems.length) {
    const context = await savedContext(db, campaign, { post: row.id });
    let polished = await polishPost(context, draftOf(row), textProblems, { db, deadline, ...testDeps });
    await resume(db, campaign, row);
    // A follower keeps its language's headline and graphic words: every channel shows the same words.
    const { data: posts, error } = await db.from("post_variants").select("*").eq("campaign_id", campaign.id);
    if (error) throw new Error(`Could not read the campaign's posts: ${error.message}`);
    const first = firstOfLanguage(campaign, posts, row.language);
    if (first && first.id !== row.id) polished = withSharedWords(polished, first);
    const saved = await saveRewrite(db, row, polished, "fixing", { review: withoutFixed(TEXT_FIXES) });
    if (!saved) return;
    current = saved;
    if (designProblems.length) {
      await queuePolish(db, row);
      return;
    }
  }

  let redesigned = false;
  if (designProblems.length) {
    const found = await findLead(db, campaign);
    if (found.lead && found.lead.id !== row.id) {
      // A follower: the lead takes the problems, and this post keeps the campaign's one design.
      await handToLead(db, found.lead, current, issues.filter((issue) => DESIGN_FIXES.has(issue.fix)));
      const doc = found.docs.get(found.lead.id);
      if (doc?.art) await shareDesign(db, current, found.lead, doc, doc.template);
    } else {
      await redesign(db, campaign, current, designProblems, current.review_round, deadline, { swapPhoto: issues.some((issue) => issue.fix === "swap_photo") });
      redesigned = true;
    }
  }
  // A check lost on the way (its queuing failed before a run again) is queued again, so the review is not left waiting.
  if (!current.checked_at && !current.busy) {
    await enqueue(db, row.workspace_id, "check_post", { post_id: row.id, campaign_id: row.campaign_id }, `check_post:${row.id}`);
  }
  await toReview(db, current, "fixing");
  if (redesigned) await shareWithFollowers(db, campaign, current);
  await refreshStage(db, campaign);
}

/** What a person can ask of a whole campaign's look (adjust_campaign_look). */
export const ADJUSTMENTS = ["bigger_logo", "another_layout", "shorter", "more_playful"] as const;
export type Adjustment = (typeof ADJUSTMENTS)[number];

const AdjustPayload = z.object({ campaign_id: z.uuid(), choice: z.enum(ADJUSTMENTS) });

/** The writer's instruction for an adjustment of the words. */
const COPY_ADJUSTMENTS: Record<"shorter" | "more_playful", string> = {
  shorter:
    "A person asked for this post to be shorter. Write a shorter caption and shorter words for the graphic (headline, subline, button), saying the same things. Keep every fact, price, discount, date, link and the call to action exactly as they are, and add nothing new.",
  more_playful:
    "A person asked for this post to be more playful. Give the caption and the words for the graphic a livelier, warmer tone with a light touch of wit. Keep every fact, price, discount, date, link and the call to action exactly as they are, and invent nothing.",
};

/** A campaign's posts in its order: the first language's channels first. */
function inCampaignOrder<T extends Pick<PostRow, "language" | "channel">>(campaign: Pick<CampaignRow, "languages" | "channels">, posts: readonly T[]): T[] {
  const order = (post: T) => campaign.languages.indexOf(post.language) * 100 + (campaign.channels as string[]).indexOf(post.channel);
  return [...posts].sort((a, b) => order(a) - order(b));
}

/** A language's first post, in the campaign's order, of those a person has not sent on: the one whose headline and graphic words the others show. */
function firstOfLanguage(campaign: Pick<CampaignRow, "languages" | "channels">, posts: readonly PostRow[], language: string): PostRow | undefined {
  return inCampaignOrder(campaign, posts.filter((post) => editable(post))).find((post) => post.language === language);
}

/**
 * One look: a post's rewrite keeps its language's first post's headline and
 * graphic words (and the claims those state), as when the campaign was written.
 */
function withSharedWords(polished: PostDraft, first: PostRow): PostDraft {
  const lead = draftOf(first);
  const claims = [...polished.claims];
  for (const claim of lead.claims) if (!claims.some((own) => own.text === claim.text)) claims.push(claim);
  return { ...polished, headline: lead.headline, ...(lead.imageText ? { imageText: { ...lead.imageText } } : {}), claims: claims.slice(0, 60) };
}

/**
 * A person's adjustment of the whole campaign's look, made to every post it
 * can still change (adjust_campaign_look moved them out of their finished
 * state first, so the campaign runs again until they are through review):
 *
 * - a bigger logo: the lead's design is kept, with its logo drawn larger;
 * - another layout: the lead is designed again in a clearly different
 *   arrangement (like a review's third round);
 *   each then goes to every other post, which is drawn and reviewed again;
 * - shorter or more playful words: each post is rewritten by the writer, one
 *   per run (each language's first post first, whose headline and graphic
 *   words the others then share), and checked and reviewed again.
 */
export async function adjustCampaignLookJob({ db, job, deadline }: JobContext) {
  const { campaign_id, choice } = AdjustPayload.parse(job.payload);
  const campaign = await loadCampaign(db, job.workspace_id, campaign_id);
  if (!campaign || (campaign.status !== "generating" && campaign.status !== "needs_model")) return;
  if (choice === "bigger_logo" || choice === "another_layout") await adjustDesign(db, campaign, choice, deadline);
  else if (!(await adjustWords(db, job, campaign, choice, deadline))) return;
  await refreshStage(db, campaign);
  await finishCampaign(db, campaign);
}

async function adjustDesign(db: ServiceClient, campaign: CampaignRow, choice: "bigger_logo" | "another_layout", deadline: number | undefined) {
  const found = await findLead(db, campaign);
  const lead = found.lead;
  if (!lead || !found.docs.get(lead.id)?.art) {
    // Nothing of the design can change (every post was sent for approval meanwhile, say): the posts go back as they were.
    for (const row of found.posts) {
      if (row.review_state === "designing" && found.docs.get(row.id)?.art) await toReview(db, row, "designing");
    }
    return;
  }
  if (lead.review_state !== "designing") {
    // Run again after the lead was done: the others still waiting take its design.
    await shareWithFollowers(db, campaign, lead);
    return;
  }
  if (choice === "bigger_logo") {
    const stored = await db.from("designs").select("scene, template_key, revision").eq("post_variant_id", lead.id).single();
    if (stored.error) throw new Error(`Could not read the design: ${stored.error.message}`);
    const doc = readDesign(stored.data.scene, stored.data.template_key as TemplateKey);
    const next: DesignDoc = { ...doc, logoScale: biggerLogo(doc.logoScale) };
    const saved = await db
      .from("designs")
      .update({ scene: next as unknown as NonNullable<Json>, revision: stored.data.revision + 1, updated_at: new Date().toISOString() })
      .eq("post_variant_id", lead.id);
    if (saved.error) throw new Error(`Could not save the design: ${saved.error.message}`);
  } else {
    await redesign(db, campaign, lead, [ANOTHER_ARRANGEMENT], 3, deadline, { arrangementOnly: true });
  }
  await toReview(db, lead, "designing");
  await shareWithFollowers(db, campaign, lead);
}

/**
 * Rewrites the next post waiting for the adjustment. Each language's first
 * post goes first; the others then take its headline and graphic words (and
 * the claims those state), as when the campaign was written. Returns false
 * when it queued itself again for the next post.
 */
async function adjustWords(db: ServiceClient, job: JobContext["job"], campaign: CampaignRow, choice: "shorter" | "more_playful", deadline: number | undefined): Promise<boolean> {
  const { data: posts, error } = await db.from("post_variants").select("*").eq("campaign_id", campaign.id);
  if (error) throw new Error(`Could not read the campaign's posts: ${error.message}`);
  const ordered = inCampaignOrder(campaign, posts.filter((post) => editable(post)));
  const pending = ordered.filter((post) => post.busy && settled(post.review_state));
  if (pending.length === 0) return true;
  const next = pending.find((post) => firstOfLanguage(campaign, posts, post.language)?.id === post.id) ?? pending[0]!;
  const context = await savedContext(db, campaign, { post: next.id });
  let polished = await polishPost(context, draftOf(next), [`tone and length: ${COPY_ADJUSTMENTS[choice]}`], { db, deadline, ...testDeps });
  await resume(db, campaign, next);
  const first = firstOfLanguage(campaign, posts, next.language);
  if (first && first.id !== next.id) polished = withSharedWords(polished, first);
  const saved = await saveRewrite(db, next, polished, next.review_state as ReviewState, { busy: false, review_round: 0 }, true);
  if (saved) await toReview(db, saved, saved.review_state as ReviewState);
  if (pending.length > 1) {
    await enqueue(db, campaign.workspace_id, "adjust_campaign_look", job.payload, `adjust_campaign_look:${campaign.id}`);
    await refreshStage(db, campaign);
    return false;
  }
  return true;
}

/**
 * An adjustment that gave up: what it had not reached goes back as it was
 * (the posts waiting for a design to their review, the posts waiting for
 * their words freed), and the campaign finishes as usual rather than failing.
 */
export async function abandonAdjustment(db: ServiceClient, campaignId: string) {
  const campaign = await db.from("campaigns").select("*").eq("id", campaignId).maybeSingle();
  if (campaign.error) throw new Error(`Could not load the campaign: ${campaign.error.message}`);
  if (!campaign.data) return;
  const { data: posts, error } = await db.from("post_variants").select("*").eq("campaign_id", campaignId);
  if (error) throw new Error(`Could not read the campaign's posts: ${error.message}`);
  for (const row of posts) {
    if (row.review_state === "designing") await toReview(db, row, "designing");
    else if (row.busy && settled(row.review_state)) await db.from("post_variants").update({ busy: false }).eq("id", row.id).eq("busy", true);
  }
  await db.from("campaigns").update({ adjusting: null }).eq("id", campaignId);
  await refreshStage(db, campaign.data);
  await finishCampaign(db, campaign.data);
}


/**
 * The campaign is ready once every language has all its posts, each checked,
 * not being rewritten, and through its review. A campaign still shown as
 * waiting for AI finishes too: nothing it waited for is left.
 */
export async function finishCampaign(db: ServiceClient, campaign: CampaignRow) {
  if (campaign.status !== "generating" && campaign.status !== "needs_model") return;
  const { data: posts, error } = await db.from("post_variants").select("language, checked_at, busy, review_state").eq("campaign_id", campaign.id);
  if (error) throw new Error(`Could not read posts: ${error.message}`);
  const complete = campaign.languages.every(
    (language) => posts.filter((post) => post.language === language).length === campaign.channels.length,
  );
  if (!complete || posts.some((post) => !post.checked_at || post.busy || !settled(post.review_state))) return;
  const updated = await db
    .from("campaigns")
    .update({ status: "ready", stage: "ready", adjusting: null, error_code: null, error_params: {} })
    .eq("id", campaign.id)
    .in("status", ["generating", "needs_model"])
    .select("id");
  if (updated.error) throw new Error(`Could not finish the campaign: ${updated.error.message}`);
  // Every sentence was checked before the posts were designed (check_copy); a
  // person's later changes are checked again by verify_claims.
  if (updated.data.length) campaign.status = "ready";
}
