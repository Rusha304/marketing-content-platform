import type { CampaignDraft, PostDraft } from "@/lib/ai/schemas";
import { defaultTemplate, TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import type { GenerationContext } from "@/lib/campaigns/context";

/**
 * A model's answer is untrusted: it may cite facts or assets it was never
 * offered, name a template that does not exist, or ask for a carousel the
 * channel cannot take. Whatever does not check out is dropped or replaced
 * with a safe default before anything is saved.
 */
export function sanitizePost(post: PostDraft, context: GenerationContext, language: string): PostDraft {
  const factIds = new Set(context.facts.map((fact) => fact.id));
  const assetIds = new Set(context.assets.map((asset) => asset.id));
  const limits = context.limits[post.channel];

  const slides = post.slides ?? [];
  const carousel =
    post.format === "carousel" &&
    limits.carousel !== null &&
    slides.length >= limits.carousel.min &&
    slides.length <= limits.carousel.max;
  const format = carousel ? "carousel" : "single";
  const assetId = post.assetId && assetIds.has(post.assetId) ? post.assetId : null;
  const templateKey: TemplateKey =
    format === "carousel"
      ? "carousel"
      : (TEMPLATE_KEYS as readonly string[]).includes(post.templateKey) && post.templateKey !== "carousel"
        ? (post.templateKey as TemplateKey)
        : defaultTemplate(format, assetId !== null);

  // Letters, digits and underscores only: no spaces, line breaks, control or
  // direction characters, which would break the tag or hide text.
  const hashtags = [
    ...new Set(post.hashtags.map((tag) => tag.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_]/gu, "")).filter(Boolean)),
  ].slice(0, limits.maxHashtags);

  return {
    ...post,
    language,
    format,
    slides: carousel ? slides : undefined,
    link: post.link || null,
    hashtags,
    claims: post.claims.map((claim) => ({ ...claim, factId: claim.factId && factIds.has(claim.factId) ? claim.factId : null })),
    templateKey,
    assetId,
  };
}

export function sanitizeBrief(brief: CampaignDraft["brief"], context: GenerationContext): CampaignDraft["brief"] {
  const sources = new Set(context.facts.map((fact) => fact.sourceId).filter((id): id is string => id !== null));
  return { ...brief, sourcesUsed: [...new Set(brief.sourcesUsed.filter((id) => sources.has(id)))] };
}
