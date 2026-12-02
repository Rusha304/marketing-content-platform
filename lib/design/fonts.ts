/**
 * Fonts a brand kit can use. Each covers Korean and Latin, ships with the app
 * (no request to a font service when building or rendering) and is loaded by
 * `components/design/brand-fonts.ts`. The keys are also listed in the
 * database (`private.brand_heading_fonts`, `private.brand_body_fonts`); a test
 * keeps the lists equal.
 */
export const BRAND_FONTS = [
  { key: "noto-sans-kr", family: "Noto Sans KR", category: "sans", weights: [400, 700], body: true },
  { key: "ibm-plex-sans-kr", family: "IBM Plex Sans KR", category: "sans", weights: [400, 700], body: true },
  { key: "nanum-myeongjo", family: "Nanum Myeongjo", category: "serif", weights: [400, 700], body: true },
  { key: "gowun-dodum", family: "Gowun Dodum", category: "rounded", weights: [400], body: true },
  // A display face: bold by design, for headings only.
  { key: "black-han-sans", family: "Black Han Sans", category: "display", weights: [400], body: false },
] as const;

export type BrandFont = (typeof BRAND_FONTS)[number];
export type FontKey = BrandFont["key"];
export type FontCategory = BrandFont["category"];

export const HEADING_FONT_KEYS = BRAND_FONTS.map((font) => font.key);
export const BODY_FONT_KEYS = BRAND_FONTS.filter((font) => font.body).map((font) => font.key);

export function brandFont(key: FontKey): BrandFont {
  return BRAND_FONTS.find((font) => font.key === key) ?? BRAND_FONTS[0];
}

const GENERIC: Record<FontCategory, string> = {
  sans: "sans-serif",
  serif: "serif",
  rounded: "sans-serif",
  display: "sans-serif",
};

/** A CSS font-family value with a generic fallback. */
export function fontStack(key: FontKey): string {
  const font = brandFont(key);
  return `"${font.family}", ${GENERIC[font.category]}`;
}

/** The heaviest weight the font ships that does not exceed `wanted`. */
export function fontWeight(key: FontKey, wanted: 400 | 700): number {
  const weights: readonly number[] = brandFont(key).weights;
  return weights.includes(wanted) ? wanted : (weights[0] ?? 400);
}
