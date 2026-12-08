import { z } from "zod";
import { BRAND_FONTS, type FontKey } from "@/lib/design/fonts";
import { SHAPE_KINDS } from "@/lib/design/scene";

/**
 * Art direction: the choices the AI art director makes for one post's
 * graphic on top of its template. Every value is from a fixed list or a
 * bounded number, so whatever a model answers draws something valid; the
 * code then keeps creative layers in safe zones (lib/design/art.ts) and the
 * visual review checks the result.
 */

/** How the brand colours are used: a light page, a dark page, the brand colour as the page, or a soft tint. */
export const COLOR_MODES = ["light", "dark", "brand", "tint"] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

/** Which brand colour plays the accent (buttons, badges, highlights). */
export const ACCENT_ROLES = ["accent", "secondary", "primary"] as const;
export type AccentRole = (typeof ACCENT_ROLES)[number];

/** How much decoration the template keeps and the art director adds. */
export const DECOR_STYLES = ["none", "minimal", "geometric", "organic", "bold"] as const;
export type DecorStyle = (typeof DECOR_STYLES)[number];

/** A colour wash over the photo, drawn with a blend mode. */
export const PHOTO_TREATMENTS = ["natural", "warm", "cool", "duotone", "soft"] as const;
export type PhotoTreatment = (typeof PHOTO_TREATMENTS)[number];

/** Where the logo goes; "auto" keeps the template's place. */
export const LOGO_SPOTS = ["auto", "top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type LogoSpot = (typeof LOGO_SPOTS)[number];

/** Colours a creative layer may take, by role, so a kit change carries through. */
export const ART_COLORS = ["primary", "secondary", "accent", "background", "text", "white", "black"] as const;
export type ArtColor = (typeof ART_COLORS)[number];

/**
 * Font pairings. "brand" keeps the kit's own fonts; the others are curated
 * pairs of fonts the app ships, each with a mood the art director can match.
 */
export const FONT_PAIRINGS = {
  brand: null,
  editorial: { heading: "fraunces", body: "noto-sans-kr" },
  classic: { heading: "nanum-myeongjo", body: "nanum-myeongjo" },
  modern: { heading: "bricolage-grotesque", body: "ibm-plex-sans-kr" },
  clean: { heading: "ibm-plex-sans-kr", body: "ibm-plex-sans-kr" },
  friendly: { heading: "gowun-dodum", body: "gowun-dodum" },
  bold: { heading: "black-han-sans", body: "noto-sans-kr" },
} as const satisfies Record<string, { heading: FontKey; body: FontKey } | null>;
export type FontPairing = keyof typeof FONT_PAIRINGS;
export const FONT_PAIRING_KEYS = Object.keys(FONT_PAIRINGS) as FontPairing[];

/** What each pairing feels like, for the art director's prompt. */
export const FONT_PAIRING_MOODS: Record<FontPairing, string> = {
  brand: "the brand kit's own fonts",
  editorial: "elegant serif headline, calm sans body: premium, beauty, fashion, lifestyle",
  classic: "traditional serif throughout: heritage, finance, insurance, trust",
  modern: "characterful grotesque headline: tech, startups, bold launches",
  clean: "neutral sans throughout: corporate, professional, clear information",
  friendly: "soft rounded letters: food, family, community, playful",
  bold: "heavy display headline: sales, events, loud announcements",
};

const fraction = z.number().finite().min(0).max(1);

/** A decorative layer the art director adds: a shape in a brand colour, kept clear of text, logo and photo subject. */
export const CreativeLayer = z.object({
  kind: z.enum(SHAPE_KINDS),
  color: z.enum(ART_COLORS),
  x: fraction,
  y: fraction,
  width: z.number().finite().min(0.02).max(1),
  height: z.number().finite().min(0.02).max(1),
  rotation: z.number().finite().min(-180).max(180).default(0),
  opacity: z.number().finite().min(0.05).max(1).default(1),
});
export type CreativeLayer = z.infer<typeof CreativeLayer>;

export const ArtDirection = z.object({
  mode: z.enum(COLOR_MODES).default("light"),
  accent: z.enum(ACCENT_ROLES).default("accent"),
  fonts: z.enum(FONT_PAIRING_KEYS as [FontPairing, ...FontPairing[]]).default("brand"),
  decor: z.enum(DECOR_STYLES).default("minimal"),
  /** Varies where decoration falls, so two posts on one template still differ. */
  seed: z.number().int().min(0).max(9999).default(0),
  /** Mirrors the layout left to right. */
  mirror: z.boolean().default(false),
  photo: z.enum(PHOTO_TREATMENTS).default("natural"),
  logo: z.enum(LOGO_SPOTS).default("auto"),
  /** A generated background image (an asset id), drawn under everything with a wash for contrast. */
  background: z.uuid().nullable().default(null),
  extras: z.array(CreativeLayer).max(6).default([]),
});
export type ArtDirection = z.infer<typeof ArtDirection>;

/** Whether every font in the pairings is one the app ships (a test keeps this true). */
export function pairingFontsShip(): boolean {
  const keys = new Set<string>(BRAND_FONTS.map((font) => font.key));
  return Object.values(FONT_PAIRINGS).every((pair) => pair === null || (keys.has(pair.heading) && keys.has(pair.body)));
}
