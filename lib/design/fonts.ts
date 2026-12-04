/**
 * Fonts a brand kit can use. Each ships with the app (no request to a font
 * service when building or rendering) and is loaded by
 * `components/design/brand-fonts.ts`. Most cover Korean and Latin; the two
 * Latin display faces at the end draw Hangul in Noto Sans KR (see
 * `fontStack`). The keys are also listed in the database
 * (`private.brand_heading_fonts`, `private.brand_body_fonts`) in this order;
 * a test keeps the lists equal, so new fonts go at the end.
 */
export const BRAND_FONTS = [
  { key: "noto-sans-kr", family: "Noto Sans KR", category: "sans", weights: [400, 700], body: true },
  { key: "ibm-plex-sans-kr", family: "IBM Plex Sans KR", category: "sans", weights: [400, 700], body: true },
  { key: "nanum-myeongjo", family: "Nanum Myeongjo", category: "serif", weights: [400, 700], body: true },
  { key: "gowun-dodum", family: "Gowun Dodum", category: "rounded", weights: [400], body: true },
  // A display face: bold by design, for headings only.
  { key: "black-han-sans", family: "Black Han Sans", category: "display", weights: [400], body: false },
  // Latin-only variable faces: `face` is the name their stylesheet registers,
  // and Korean falls back to Noto Sans KR. A characterful grotesque, for
  // headings only (it reads loud at body sizes)...
  {
    key: "bricolage-grotesque",
    family: "Bricolage Grotesque",
    face: "Bricolage Grotesque Variable",
    category: "display",
    weights: [400, 700],
    body: false,
  },
  // ...and an editorial serif whose regular weight reads well as body text.
  { key: "fraunces", family: "Fraunces", face: "Fraunces Variable", category: "serif", weights: [400, 700], body: true },
] as const;

/** What draws Hangul for a kit font that has none. */
const KOREAN_FALLBACK = "Noto Sans KR";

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

/**
 * The face a text needs besides the brand kit's, by the script it is written
 * in, and whether it goes first. The kit's fonts are Korean: they cover Latin
 * and Hangul, and their Han characters and kana have Korean forms, so
 * Japanese and Chinese text is drawn in Noto Sans JP or SC first (Latin
 * letters in it too), while Devanagari, which no kit font has, falls back to
 * Noto Sans Devanagari after the kit's font. `language` decides for text that
 * is all Han characters, which Japanese and Chinese share.
 */
export function scriptFallback(text: string, language?: string): { family: string; first: boolean } | null {
  const primary = language?.trim().toLowerCase().split(/[-_]/)[0];
  if (primary === "ja" || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return { family: "Noto Sans JP", first: true };
  if (primary === "zh" || (/\p{Script=Han}/u.test(text) && !/\p{Script=Hangul}/u.test(text))) return { family: "Noto Sans SC", first: true };
  if (primary === "hi" || /\p{Script=Devanagari}/u.test(text)) return { family: "Noto Sans Devanagari", first: false };
  return null;
}

/** A CSS font-family value for drawing `text` in the kit's font, with its script's face and a generic fallback. */
export function fontStack(key: FontKey, text = "", language?: string): string {
  const font = brandFont(key);
  // A Latin-only face is followed by Noto Sans KR, so Hangul in it still draws in a kit-quality face.
  const brand = "face" in font ? [`"${font.face}"`, `"${KOREAN_FALLBACK}"`] : [`"${font.family}"`];
  const extra = scriptFallback(text, language);
  const families = extra ? (extra.first ? [`"${extra.family}"`, ...brand] : [...brand, `"${extra.family}"`]) : brand;
  return `${families.join(", ")}, ${GENERIC[font.category]}`;
}

/**
 * The weight to draw `text` at: the heaviest the kit's font ships that does
 * not exceed `wanted`. Japanese and Chinese text is drawn in Noto Sans JP or
 * SC instead (see `scriptFallback`), which ship 400 and 700, so it keeps the
 * weight asked for even when the kit's font has only 400. Pass the same text
 * and language as to `fontStack`, so measuring, loading and drawing agree.
 */
export function fontWeight(key: FontKey, wanted: 400 | 700, text = "", language?: string): number {
  if (scriptFallback(text, language)?.first) return wanted;
  const weights: readonly number[] = brandFont(key).weights;
  return weights.includes(wanted) ? wanted : (weights[0] ?? 400);
}
