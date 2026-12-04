import { colorsFromPalette } from "@/lib/brand/palette";
import { z } from "zod";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { brandColorsSchema, brandFontsSchema } from "@/lib/brand/schema";
import { CHANNELS, defaultTemplate, TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { pickBadge } from "@/lib/design/badge";
import { readDesign, type DesignDoc } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";

/**
 * An approved version, as post_snapshot() froze it. Exports and publishing
 * read the post's copy, design and brand look from here, never from the live
 * rows, so what was approved is what goes out.
 */
const Snapshot = z.object({
  post: z.object({
    id: z.uuid(),
    channel: z.enum(CHANNELS),
    language: z.string(),
    format: z.enum(["single", "carousel"]),
    headline: z.string(),
    caption: z.string(),
    cta: z.string(),
    link: z.string().nullable(),
    hashtags: z.array(z.string()),
    slides: z.array(z.object({ headline: z.string().optional(), body: z.string().optional() }).passthrough()).catch([]),
    claims: z.array(z.object({ text: z.string(), factId: z.string().nullable().optional() }).passthrough()).catch([]),
    asset_id: z.string().nullable(),
    template_key: z.string().nullable().optional(),
  }),
  design: z.unknown(),
  brand: z.object({ colors: z.unknown(), fonts: z.unknown(), logo: z.unknown(), palette: z.unknown() }).partial(),
  facts: z.record(z.string(), z.object({ attribute: z.string(), status: z.string() })).catch({}),
});
export type Snapshot = z.infer<typeof Snapshot>;

export function readSnapshot(value: unknown): Snapshot | null {
  const parsed = Snapshot.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The design document the version froze, or its template's default if it cannot be read. */
export function snapshotDesign(snapshot: Snapshot): DesignDoc {
  const known = (TEMPLATE_KEYS as readonly string[]).includes(snapshot.post.template_key ?? "");
  const fallback: TemplateKey = known
    ? (snapshot.post.template_key as TemplateKey)
    : defaultTemplate(snapshot.post.format, snapshot.post.asset_id !== null);
  return readDesign(snapshot.design, fallback);
}

/** What a scene is built from, all taken from the snapshot. */
export function snapshotInputs(snapshot: Snapshot, placeholder: DesignInputs["placeholder"], hasLogo: boolean): DesignInputs {
  const { post } = snapshot;
  const colors = brandColorsSchema.safeParse(snapshot.brand.colors);
  const fonts = brandFontsSchema.safeParse(snapshot.brand.fonts);
  const copy = [post.headline, post.caption, post.cta, ...post.slides.flatMap((slide) => [slide.headline ?? "", slide.body ?? ""])].join("\n");
  const claims = post.claims.flatMap((claim) => (claim.factId ? [{ text: claim.text, factId: claim.factId }] : []));
  return {
    post: {
      format: post.format,
      language: post.language,
      headline: post.headline,
      caption: post.caption,
      cta: post.cta,
      slides: post.slides.map((slide) => ({ headline: slide.headline, body: slide.body })),
      assetId: post.asset_id,
    },
    badge: pickBadge(claims, new Map(Object.entries(snapshot.facts)), copy),
    brand: { colors: colors.success ? colors.data : (colorsFromPalette(snapshot.brand.palette) ?? DEFAULT_COLORS), fonts: fonts.success ? fonts.data : DEFAULT_FONTS, hasLogo },
    placeholder,
  };
}
