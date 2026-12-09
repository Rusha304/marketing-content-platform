import { readFileSync } from "node:fs";
import path from "node:path";
import { GlobalFonts } from "@napi-rs/canvas";
import { ELLIPSIS } from "@/lib/design/fit";
import { fontStack, fontWeight } from "@/lib/design/fonts";
import { drawnText } from "@/lib/design/render";
import type { Scene } from "@/lib/design/scene";

/**
 * The brand kit's fonts on the server, from the same files the browser draws
 * them with: the stylesheets components/design/brand-fonts.ts imports (a test
 * keeps the two lists equal). Each stylesheet declares its font in
 * unicode-range slices; the canvas picks one face per family name, not one
 * per character, so each slice is registered under a name of its own and a
 * family is drawn as the list of its slices that the scene's words need.
 */
export const FONT_STYLESHEETS = [
  "@fontsource/noto-sans-kr/400.css",
  "@fontsource/noto-sans-kr/700.css",
  "@fontsource/ibm-plex-sans-kr/400.css",
  "@fontsource/ibm-plex-sans-kr/700.css",
  "@fontsource/nanum-myeongjo/400.css",
  "@fontsource/nanum-myeongjo/700.css",
  "@fontsource/gowun-dodum/400.css",
  "@fontsource/black-han-sans/400.css",
  "@fontsource-variable/bricolage-grotesque/wght.css",
  "@fontsource-variable/fraunces/wght.css",
  "@fontsource/noto-sans-jp/400.css",
  "@fontsource/noto-sans-jp/700.css",
  "@fontsource/noto-sans-sc/400.css",
  "@fontsource/noto-sans-sc/700.css",
  "@fontsource/noto-sans-devanagari/400.css",
  "@fontsource/noto-sans-devanagari/700.css",
] as const;

interface Face {
  /** The name this slice is registered under. */
  alias: string;
  family: string;
  /** One weight, or a variable face's range. */
  weight: [number, number];
  /** Inclusive code point ranges; empty covers everything. */
  ranges: [number, number][];
  file: string;
}

/** Where installed packages are: the app's own node_modules (traced into the server bundle, see next.config.ts). */
function packagesRoot() {
  return path.join(process.cwd(), "node_modules");
}

function parseRanges(value: string | undefined): [number, number][] {
  if (!value) return [];
  return value.split(",").flatMap((part) => {
    const match = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part.trim());
    if (!match) return [];
    const start = match[1]!;
    // "U+4??" is a range written with wildcards.
    if (start.includes("?")) return [[Number.parseInt(start.replace(/\?/g, "0"), 16), Number.parseInt(start.replace(/\?/g, "f"), 16)] as [number, number]];
    const lo = Number.parseInt(start, 16);
    return [[lo, match[2] ? Number.parseInt(match[2], 16) : lo] as [number, number]];
  });
}

let faces: Face[] | null = null;

/** Every @font-face the stylesheets declare, in their order. */
export function fontFaces(): Face[] {
  if (faces) return faces;
  const found: Face[] = [];
  for (const sheet of FONT_STYLESHEETS) {
    const file = path.join(packagesRoot(), sheet);
    const css = readFileSync(file, "utf8");
    for (const block of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
      const body = block[1]!;
      const get = (name: string) => new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(body)?.[1]?.trim();
      const family = get("font-family")?.replace(/^['"]|['"]$/g, "");
      const style = get("font-style") ?? "normal";
      const url = /url\(\.?\/?([^)]+\.woff2)\)/.exec(get("src") ?? "")?.[1];
      if (!family || !url || style !== "normal") continue;
      const weights = (get("font-weight") ?? "400").split(/\s+/).map(Number);
      found.push({
        alias: `Aurelle Face ${found.length}`,
        family,
        weight: [weights[0] ?? 400, weights[1] ?? weights[0] ?? 400],
        ranges: parseRanges(get("unicode-range")),
        file: path.join(path.dirname(file), url),
      });
    }
  }
  faces = found;
  return found;
}

const covers = (face: Face, code: number) => face.ranges.length === 0 || face.ranges.some(([lo, hi]) => code >= lo && code <= hi);

const registered = new Set<string>();

function register(face: Face) {
  if (registered.has(face.alias)) return;
  const weight = face.weight[0] === face.weight[1] ? String(face.weight[0]) : `${face.weight[0]} ${face.weight[1]}`;
  const key = GlobalFonts.registerFromPath(face.file, face.alias, { weight, style: "normal" });
  // A font that does not load draws in some other face: the server does not draw the post then.
  if (!key) throw new Error(`Could not load the font file ${path.basename(face.file)}`);
  registered.add(face.alias);
}

/** The families of a CSS font-family list, without quotes; generic names are dropped (the server has no fonts of its own). */
function families(stack: string): string[] {
  return stack
    .split(",")
    .map((family) => family.trim().replace(/^['"]|['"]$/g, ""))
    .filter((family) => family && !["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui"].includes(family));
}

/** Faces the server draws a character in when its text's own fonts lack it, as the browser falls back to the system's. */
const LAST_RESORT = ["Noto Sans KR", "Noto Sans JP", "Noto Sans SC", "Noto Sans Devanagari"];

/**
 * A family's slices at the weight drawn: as a browser matches font-weight,
 * the weight itself (or a variable face's range holding it), else the nearest
 * the family ships (a 400-only face drawn bold, say).
 */
function facesAt(all: Face[], family: string, weight: number): Face[] {
  const own = all.filter((face) => face.family === family);
  const exact = own.filter((face) => weight >= face.weight[0] && weight <= face.weight[1]);
  if (exact.length || own.length === 0) return exact;
  const distance = (face: Face) => Math.min(Math.abs(face.weight[0] - weight), Math.abs(face.weight[1] - weight));
  const nearest = Math.min(...own.map(distance));
  return own.filter((face) => distance(face) === nearest);
}

/** Characters that need no glyph of their own. */
const blank = (code: number) => code <= 0x20 || (code >= 0x200b && code <= 0x200d) || code === 0xfeff || code === 0x00a0;

/** Turns a browser font-family list into the server's: the registered slices of each family. */
export type FamilyMap = (stack: string, weight: number) => string;

/**
 * Registers the font slices a scene's words need and returns how its font
 * lists are written on the server. Throws when a character has no face in
 * its text's list (an emoji, say): such a post is drawn by the open page,
 * which has the system's fonts.
 */
export function sceneFonts(scene: Scene): FamilyMap {
  const all = fontFaces();
  // What each (font list, weight) draws: the text's characters and the ellipsis a cut adds.
  const needs = new Map<string, { stack: string; weight: number; codes: Set<number> }>();
  for (const layer of scene.layers) {
    if (layer.type !== "text") continue;
    const stack = fontStack(layer.style.font, layer.text, scene.language);
    const weight = fontWeight(layer.style.font, layer.style.weight, layer.text, scene.language);
    const key = `${weight}\u0000${stack}`;
    const entry = needs.get(key) ?? { stack, weight, codes: new Set<number>() };
    for (const char of drawnText(layer, scene.language) + ELLIPSIS) {
      const code = char.codePointAt(0) ?? 0;
      if (!blank(code)) entry.codes.add(code);
    }
    needs.set(key, entry);
  }
  const lists = new Map<string, string>();
  for (const [key, { stack, weight, codes }] of needs) {
    const names = families(stack);
    const used: Face[] = [];
    for (const family of names) {
      const slices = facesAt(all, family, weight);
      if (slices.length === 0) throw new Error(`No font files for ${family}`);
      for (const face of slices) if ([...codes].some((code) => covers(face, code))) used.push(face);
    }
    // Words of spaces alone still need a face to be measured in.
    if (used.length === 0) used.push(...facesAt(all, names[0] ?? "", weight).slice(0, 1));
    // A character the list does not have (a currency sign, say) is drawn by
    // the browser in a face of the system's; on the server, in the app's Noto
    // faces, after the list's own.
    for (const code of codes) {
      if (used.some((face) => covers(face, code))) continue;
      const stand = LAST_RESORT.flatMap((family) => facesAt(all, family, weight)).find((face) => covers(face, code));
      if (!stand) throw new Error(`No font draws U+${code.toString(16).toUpperCase()}`);
      used.push(stand);
    }
    for (const face of used) register(face);
    lists.set(key, used.map((face) => `"${face.alias}"`).join(", "));
  }
  return (stack, weight) => {
    const list = lists.get(`${weight}\u0000${stack}`);
    if (list === undefined) throw new Error(`Font list not prepared: ${weight} ${stack}`);
    return list;
  };
}
