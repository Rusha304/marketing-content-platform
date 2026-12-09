import { defaultTemplate, TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import type { Json } from "@/lib/db/types";
import type { PostCopy } from "@/lib/design/inputs";

/**
 * How a stored post is read for its graphic. The campaign page
 * (lib/design/queries.ts) and the server's drawing
 * (lib/jobs/handlers/draw.ts) both read posts through these, so they draw
 * the same words.
 */

/** The template a post's design falls back to when its stored document cannot be read. */
export function fallbackTemplate(post: { template_key: string | null; format: "single" | "carousel"; asset_id: string | null }): TemplateKey {
  const known = (TEMPLATE_KEYS as readonly string[]).includes(post.template_key ?? "");
  return known ? (post.template_key as TemplateKey) : defaultTemplate(post.format, post.asset_id !== null);
}

export function asSlides(value: Json): PostCopy["slides"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((slide) => {
    if (!slide || typeof slide !== "object" || Array.isArray(slide)) return [];
    const { headline, body } = slide as { headline?: unknown; body?: unknown };
    return [{ headline: typeof headline === "string" ? headline : undefined, body: typeof body === "string" ? body : undefined }];
  });
}

/** The words written for the graphic, when the writer gave any. */
export function imageTextOf(value: Json): PostCopy["imageText"] {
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
