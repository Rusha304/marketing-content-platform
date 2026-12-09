import { colorsFromPalette } from "@/lib/brand/palette";
import { z } from "zod";
import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors, type BrandFonts } from "@/lib/brand/defaults";
import { brandColorsSchema, brandFontsSchema } from "@/lib/brand/schema";
import { CHANNELS, defaultTemplate, TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { FONT_PAIRINGS, type FontPairing } from "@/lib/design/art-schema";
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
    /** The words written for the graphic, when the version froze them (lib/design/inputs.ts `imageText`). */
    image_text: z
      .object({ headline: z.string(), subline: z.string(), cta: z.string(), badge: z.string().nullable() })
      .partial()
      .nullable()
      .optional()
      .catch(null),
    /** The AI review's description of the graphic, when the version froze one (checked against the copy when written). */
    alt_text: z.string().nullable().optional().catch(null),
  }),
  design: z.unknown(),
  brand: z
    .object({ colors: z.unknown(), fonts: z.unknown(), logo: z.unknown(), palette: z.unknown(), colors_saved: z.unknown(), suggestion: z.unknown() })
    .partial(),
  facts: z.record(z.string(), z.object({ attribute: z.string(), status: z.string() })).catch({}),
  /** Each frozen image's focal point, when the AI read one, its cutout's path (assets bucket) and its backdrop colour, when it has them. */
  photos: z
    .record(
      z.string(),
      z
        .object({
          focus: z.object({ x: z.number(), y: z.number() }).nullable().optional().catch(null),
          cutout: z.string().nullable().optional().catch(null),
          /** The plain backdrop a studio shot was taken on (#rrggbb). */
          backdrop: z.string().nullable().optional().catch(null),
        })
        .passthrough(),
    )
    .optional()
    .catch({}),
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

/**
 * The colours and fonts the version froze, chosen as graphics choose them
 * (lib/brand/look.ts): the kit's once an owner saved its colours; else the
 * AI's reading of the brand; else the style profile's palette; else the
 * defaults. Versions from before `colors_saved` count a kit's colours as saved.
 */
function snapshotLook(brand: Snapshot["brand"]): { colors: BrandColors; fonts: BrandFonts } {
  const kitColors = brandColorsSchema.safeParse(brand.colors);
  const kitFonts = brandFontsSchema.safeParse(brand.fonts);
  const saved = brand.colors_saved === undefined ? kitColors.success : brand.colors_saved === true;
  if (saved && kitColors.success) return { colors: kitColors.data, fonts: kitFonts.success ? kitFonts.data : DEFAULT_FONTS };
  const reading = (brand.suggestion ?? null) as { palette?: unknown; fonts?: unknown } | null;
  const aiColors = brandColorsSchema.safeParse(reading?.palette);
  const pairing = typeof reading?.fonts === "string" && reading.fonts in FONT_PAIRINGS ? FONT_PAIRINGS[reading.fonts as FontPairing] : null;
  const fonts = pairing ? { heading: pairing.heading, body: pairing.body } : kitFonts.success && saved ? kitFonts.data : DEFAULT_FONTS;
  if (aiColors.success) return { colors: aiColors.data, fonts };
  return { colors: colorsFromPalette(brand.palette) ?? DEFAULT_COLORS, fonts };
}

/** How the logo is drawn, from the AI reading the version froze; none for older versions. */
function frozenLogoTone(brand: Snapshot["brand"]): "dark" | "light" | "colorful" | null {
  const tone = (brand.suggestion as { logo?: { tone?: unknown } | null } | null | undefined)?.logo?.tone;
  return tone === "dark" || tone === "light" || tone === "colorful" ? tone : null;
}

/** What a scene is built from, all taken from the snapshot. */
export function snapshotInputs(snapshot: Snapshot, placeholder: DesignInputs["placeholder"], hasLogo: boolean): DesignInputs {
  const { post } = snapshot;
  const look = snapshotLook(snapshot.brand);
  const focus = Object.fromEntries(
    Object.entries(snapshot.photos ?? {}).flatMap(([id, photo]) => (photo.focus ? [[id, photo.focus] as const] : [])),
  );
  const cutouts = Object.fromEntries(
    Object.entries(snapshot.photos ?? {}).flatMap(([id, photo]) => (photo.cutout ? [[id, true] as const] : [])),
  );
  const backdrops = Object.fromEntries(
    Object.entries(snapshot.photos ?? {}).flatMap(([id, photo]) => (typeof photo.backdrop === "string" && /^#[0-9a-f]{6}$/i.test(photo.backdrop) ? [[id, photo.backdrop] as const] : [])),
  );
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
      ...(post.image_text ? { imageText: post.image_text } : {}),
    },
    badge: pickBadge(claims, new Map(Object.entries(snapshot.facts)), copy),
    brand: { colors: look.colors, fonts: look.fonts, hasLogo, logoTone: frozenLogoTone(snapshot.brand) },
    placeholder,
    ...(Object.keys(focus).length ? { photoFocus: focus } : {}),
    ...(Object.keys(cutouts).length ? { photoCutouts: cutouts } : {}),
    ...(Object.keys(backdrops).length ? { photoBackdrops: backdrops } : {}),
  };
}
