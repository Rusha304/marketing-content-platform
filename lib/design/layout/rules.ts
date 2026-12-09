import { contrastRatio } from "@/lib/design/color";
import { backdropColor } from "@/lib/design/contrast";
import { RATIOS, type Layer, type Scene } from "@/lib/design/scene";

/**
 * Rules every design keeps, whatever the art director chose. Each is a pure
 * function, so the layout engine and the drawn scene apply the same rule and
 * a test can check it on its own:
 *
 * - the logo is never smaller than a readable share of the canvas;
 * - the words never leave a large empty band in the space they were given
 *   (they move toward the middle; their size is the layout's own);
 * - a badge never lies across the split between two fields of the page (a
 *   duo, diagonal or band page), never on the button or the headline, and
 *   never on a photo (on a full-page photo, never on its subject): it may sit
 *   on a panel's edge, and the ad layouts set it in the words (engine.ts);
 * - a badge has no dot in it (the tag's punched hole read as a stray bullet);
 * - the call to action always has a visible button frame.
 */

// The logo.

/**
 * The least a logo's box may be, as shares of the canvas's short side: a
 * logo drawn into a box this size (contained) stays legible at the sizes the
 * channels show posts at.
 */
export const LOGO_MIN = { w: 0.2, h: 0.075 } as const;
/** How much larger each "bigger logo" makes it, and the most it can be. */
export const LOGO_STEP = 1.3;
export const MAX_LOGO_SCALE = 2;

/** The logo's box (in the canvas's units), at least LOGO_MIN of the short side, grown by `scale`. */
export function readableLogo(base: { w: number; h: number }, short: number, scale = 1): { w: number; h: number } {
  const s = Math.min(MAX_LOGO_SCALE, Math.max(1, Number.isFinite(scale) ? scale : 1));
  return { w: Math.max(base.w, LOGO_MIN.w * short) * s, h: Math.max(base.h, LOGO_MIN.h * short) * s };
}

/** The logo scale after a person asks for a bigger logo once more. */
export function biggerLogo(current: number | undefined): number {
  return Math.min(MAX_LOGO_SCALE, Math.round((current ?? 1) * LOGO_STEP * 100) / 100);
}

// The words.

/** The most of their space the words may leave empty on one side, before they move toward the middle. */
export const MAX_EMPTY_BAND = 0.4;

/**
 * Where a block of words `height` tall starts in its room: at its anchor,
 * unless that leaves an empty band larger than MAX_EMPTY_BAND of the room on
 * the far side; then it moves toward the middle just far enough (never past
 * it), so the space is shared above and below.
 */
export function balancedTop(anchor: "top" | "middle" | "bottom", room: { y: number; h: number }, height: number): number {
  const left = Math.max(0, room.h - height);
  if (anchor === "middle") return room.y + left / 2;
  const shift = Math.min(left / 2, Math.max(0, left - MAX_EMPTY_BAND * room.h));
  return anchor === "top" ? room.y + shift : room.y + left - shift;
}

/** The largest empty band a block leaves in its room, as a share of the room's height. */
export function emptyBand(room: { y: number; h: number }, block: { y: number; h: number }): number {
  if (!(room.h > 0)) return 0;
  const above = Math.max(0, block.y - room.y);
  const below = Math.max(0, room.y + room.h - (block.y + block.h));
  return Math.max(above, below) / room.h;
}

// The badge.

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlapsBox = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, b: Box, slack: number) => a.x >= b.x - slack && a.y >= b.y - slack && a.x + a.w <= b.x + b.w + slack && a.y + a.h <= b.y + b.h + slack;

/**
 * Whether a box lies across the edge of one of `areas` (a photo, a panel, a
 * field of the page): partly on it and partly off. A box wholly on an area,
 * or wholly off it, is fine.
 */
export function straddles(box: Box, areas: readonly Box[], slack = 0.5): boolean {
  return areas.some((area) => overlapsBox(box, area) && !inside(box, area, slack));
}

/** Layer ids drawn inside a badge that read as a stray dot rather than a mark of their own. */
const BADGE_DOTS = new Set(["badge-hole"]);

// The button.

/** How far a button's fill must stand off what is behind it to read as a button; below it, it gets an outline. */
export const BUTTON_EDGE_CONTRAST = 1.6;

// The drawn scene.

const box = (layer: Layer): Box => ({ x: layer.x, y: layer.y, w: layer.width, h: layer.height });

/**
 * The rules applied to a drawn scene (fractions of the canvas), for every
 * design, a template's as well as a composed layout's:
 *
 * - the logo grows to its readable size (and a person's bigger logo), in its
 *   corner, as far as it can without reaching words, the button, a photo it
 *   is off or the shapes drawn over it (a rule, a bar), or leaving a photo it
 *   is on;
 * - dots inside a badge go;
 * - a button whose fill does not stand off its backdrop gets an outline in
 *   its label's colour.
 */
export function keepDesignRules(scene: Scene, logoScale = 1): Scene {
  const { width: rw, height: rh } = RATIOS[scene.ratio];
  // Canvas units across and down, as shares of the short side.
  const short = Math.min(rw, rh);
  const sx = short / rw;
  const sy = short / rh;
  let layers = scene.layers.filter((layer) => !BADGE_DOTS.has(layer.id));

  const logoIndex = layers.findIndex((layer) => layer.type === "logo");
  const logo = layers[logoIndex];
  if (logo && logo.type === "logo") {
    const want = readableLogo({ w: logo.width / sx, h: logo.height / sy }, 1, logoScale);
    const now = box(logo);
    // A photo, and the shapes drawn over the logo (rules, bars), it keeps as clear of as it is at its drawn size;
    // a photo it sits on, it stays on.
    const photos = layers.filter((layer) => layer.slot === "photo").map(box);
    const above = layers.filter((layer, i) => i > logoIndex && layer.type === "shape").map(box);
    const obstacles = [
      ...layers.filter((layer) => layer.type === "text" || layer.id === "cta-button" || layer.id === "badge-shape").map(box),
      ...[...photos, ...above].filter((area) => !overlapsBox(now, area)),
    ];
    const under = photos.filter((area) => inside(now, area, 1e-6));
    const right = logo.x + logo.width / 2 > 0.5;
    const bottom = logo.y + logo.height / 2 > 0.5;
    // From the size asked for down to the size it has, the first that keeps clear of the words and stays on the canvas.
    for (let step = 0; step <= 8; step++) {
      const t = 1 - step / 8;
      const w = Math.min(0.9, logo.width + (want.w * sx - logo.width) * t);
      const h = Math.min(0.5, logo.height + (want.h * sy - logo.height) * t);
      if (w <= logo.width + 1e-6 && h <= logo.height + 1e-6) break;
      const x = right ? logo.x + logo.width - w : logo.x;
      const y = bottom ? logo.y + logo.height - h : logo.y;
      const grown = { x, y, w, h };
      if (x < 0 || y < 0 || x + w > 1 || y + h > 1) continue;
      if (obstacles.some((obstacle) => overlapsBox(grown, obstacle)) || straddles(grown, under, 1e-6)) continue;
      layers = layers.map((layer, i) => (i === logoIndex ? { ...layer, x, y, width: w, height: h } : layer));
      break;
    }
  }

  const framed = { ...scene, layers };
  return {
    ...framed,
    layers: layers.map((layer, index) => {
      if (layer.id !== "cta-button" || layer.type !== "shape" || layer.style.stroke) return layer;
      const behind = backdropColor(framed, index);
      if (behind === null || contrastRatio(layer.style.fill, behind) >= BUTTON_EDGE_CONTRAST) return layer;
      // The outline is whichever ink stands off the backdrop most: the label's own colour first.
      const label = layers.find((other) => other.id === "cta" && other.type === "text");
      const inks = [...(label?.type === "text" ? [label.style.color] : []), "#141414", "#ffffff"];
      const ink = inks.reduce((best, tone) => (contrastRatio(tone, behind) > contrastRatio(best, behind) + 0.01 ? tone : best));
      return { ...layer, style: { ...layer.style, stroke: { color: ink, width: 0.004 } } };
    }),
  };
}
