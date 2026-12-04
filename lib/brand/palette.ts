import type { BrandColors } from "@/lib/brand/defaults";
import { contrastRatio, MIN_TEXT_CONTRAST, mix, normalizeHex, relativeLuminance } from "@/lib/design/color";

/**
 * Colours for designs from the style profile the app read off the business's
 * own material, for a workspace whose owner has not saved a brand kit yet.
 * Until then the graphics look like the business rather than the app's
 * default navy. The Brand page still shows the saved kit (or the defaults):
 * this is only a stand-in, never written anywhere.
 */

/** A hex code inside a palette entry such as "Deep teal #1F4E5F". */
const HEX_IN_TEXT = /#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/gi;

/** How colourful a colour must be (max minus min channel, 0 to 1) to stand for the brand. Sand and off-white are not. */
const SATURATED = 0.15;

/** A background lighter than this (relative luminance) reads as a light page; a darker one is not used as the page. */
const LIGHT_ENOUGH = 0.5;

/** The hex codes in the style profile's palette, in order and without repeats. */
export function paletteHexes(visual: unknown): string[] {
  if (!visual || typeof visual !== "object" || Array.isArray(visual)) return [];
  const palette = (visual as { palette?: unknown }).palette;
  if (!Array.isArray(palette)) return [];
  const found: string[] = [];
  for (const entry of palette) {
    if (typeof entry !== "string") continue;
    for (const match of entry.matchAll(HEX_IN_TEXT)) {
      const hex = normalizeHex(match[0]);
      if (hex && !found.includes(hex)) found.push(hex);
    }
  }
  return found;
}

function chroma(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (Math.max(...channels) - Math.min(...channels)) / 255;
}

/** Hue in degrees, 0 to 360 (0 for greys). */
function hue(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return 0;
  const h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return (h * 60 + 360) % 360;
}

function hueDistance(a: string, b: string): number {
  const d = Math.abs(hue(a) - hue(b));
  return Math.min(d, 360 - d);
}

/** `color` mixed towards `toward` in small steps until `ok` holds (or it is all `toward`). */
function nudge(color: string, toward: string, ok: (candidate: string) => boolean): string {
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const candidate = mix(color, toward, t);
    if (ok(candidate)) return candidate;
  }
  return toward;
}

const byLuminance = (a: string, b: string) => relativeLuminance(a) - relativeLuminance(b);

/**
 * Brand colours from a style profile's palette, or null when it names fewer
 * than two hex codes (bare names such as "warm sand" are not guessed at).
 *
 * - primary: the darkest colourful one, darkened if white text on it would
 *   not reach 4.5:1;
 * - accent: another colourful one, the furthest in hue from primary, else
 *   a tint of primary;
 * - background: the lightest, when it is light enough for a page, else a
 *   near-white tint of primary;
 * - secondary: one of the rest, the closest to midway between primary and
 *   background, else a mix of the two;
 * - text: primary mixed nearly to black, at least 4.5:1 on the background.
 */
export function colorsFromPalette(visual: unknown): BrandColors | null {
  const hexes = paletteHexes(visual);
  if (hexes.length < 2) return null;

  const lightest = [...hexes].sort(byLuminance).at(-1)!;
  const pageFromPalette = relativeLuminance(lightest) >= LIGHT_ENOUGH;
  const rest = pageFromPalette ? hexes.filter((hex) => hex !== lightest) : hexes;

  const colourful = rest.filter((hex) => chroma(hex) >= SATURATED).sort(byLuminance);
  const basePrimary = colourful[0] ?? [...rest].sort(byLuminance)[0]!;
  const primary = nudge(basePrimary, "#000000", (candidate) => contrastRatio("#ffffff", candidate) >= MIN_TEXT_CONTRAST);

  const others = rest.filter((hex) => hex !== basePrimary);
  const accentPool = colourful.filter((hex) => hex !== basePrimary);
  const accentFrom = accentPool.length ? accentPool : others;
  // With no second colour the palette has no accent of its own. A lighter
  // tint of primary stands in, distinct enough (3:1) to show where designs
  // draw the accent over a primary fill.
  const accent =
    [...accentFrom].sort((a, b) => hueDistance(b, primary) - hueDistance(a, primary) || chroma(b) - chroma(a))[0] ??
    nudge(primary, "#ffffff", (candidate) => contrastRatio(candidate, primary) >= 3);

  const background = pageFromPalette
    ? lightest
    : nudge(mix(primary, "#ffffff", 0.9), "#ffffff", (candidate) => relativeLuminance(candidate) >= LIGHT_ENOUGH);

  const midway = (relativeLuminance(primary) + relativeLuminance(background)) / 2;
  const secondary =
    others
      .filter((hex) => hex !== accent)
      .sort((a, b) => Math.abs(relativeLuminance(a) - midway) - Math.abs(relativeLuminance(b) - midway))[0] ??
    mix(primary, background, 0.5);

  const text = nudge(mix(primary, "#000000", 0.7), "#000000", (candidate) => contrastRatio(candidate, background) >= MIN_TEXT_CONTRAST);

  return { primary, secondary, accent, background, text };
}
