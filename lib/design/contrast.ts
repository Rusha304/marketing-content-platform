import { contrastRatio, MIN_TEXT_CONTRAST } from "@/lib/design/color";
import { RATIOS, type ImageLayer, type Layer, type Scene, type ShapeKind, type ShapeLayer, type TextLayer } from "@/lib/design/scene";

/**
 * Keeps text readable: works out the colour behind each text layer and, when
 * the text does not reach 4.5:1 on it, adds a scrim (a translucent black or
 * white box) right below the text.
 */

/** A box in fractions of the canvas. */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The average #rrggbb colour of an image layer, or null when it is not known
 * (not loaded, or a cross-origin image the canvas cannot read). `area` is the
 * part of the canvas the text covers, so the sampler may crop to it.
 */
export type SampleImage = (layer: ImageLayer, area: Area) => string | null;

const BLACK = "#000000";

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hex(channels: [number, number, number]): string {
  return `#${channels.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;
}

/** `fill` drawn at `opacity` over `below`, mixed per channel as the canvas does. */
export function blendOver(fill: string, opacity: number, below: string): string {
  const [r1, g1, b1] = rgb(fill);
  const [r2, g2, b2] = rgb(below);
  const mix = (a: number, b: number) => a * opacity + b * (1 - opacity);
  return hex([mix(r1, r2), mix(g1, g2), mix(b1, b2)]);
}

function contains(outer: Area, x: number, y: number): boolean {
  return x >= outer.x && x <= outer.x + outer.width && y >= outer.y && y <= outer.y + outer.height;
}

/** The middle 80% of a box: a shape must cover this to count as the text's backdrop. */
function middle(area: Area): Area {
  return { x: area.x + area.width * 0.1, y: area.y + area.height * 0.1, width: area.width * 0.8, height: area.height * 0.8 };
}

function covers(outer: Area, inner: Area): boolean {
  return contains(outer, inner.x, inner.y) && contains(outer, inner.x + inner.width, inner.y + inner.height);
}

function coversCentre(outer: Area, inner: Area): boolean {
  return contains(outer, inner.x + inner.width / 2, inner.y + inner.height / 2);
}

// The task's rule: an image layer with no asset is treated as unknown, like
// an image that cannot be sampled (see the report on drawing nothing instead).
function imageTone(layer: ImageLayer, area: Area, sample: SampleImage | undefined): string | null {
  if (!sample || layer.assetId === null) return null;
  return sample(layer, area);
}

/**
 * Shape kinds that are decoration, never a backdrop: patterns are mostly gaps,
 * and a ring or blob rarely fills a text's box even when its own box does.
 */
const DECORATION = new Set<ShapeKind>(["dots", "lines", "grid", "ring", "blob"]);

/** The colours a shape can show over `below`: each gradient stop, or its fill, mixed by its opacity. */
function shapeColours(layer: ShapeLayer, below: () => string | null): string[] | null {
  const { style } = layer;
  const paints =
    style.gradient && style.gradient.stops.length > 0
      ? style.gradient.stops.map((stop) => ({ color: stop.color, alpha: style.opacity * (stop.opacity ?? 1) }))
      : [{ color: style.fill, alpha: style.opacity }];
  const colours: string[] = [];
  for (const { color, alpha } of paints) {
    if (alpha >= 1) {
      colours.push(color);
      continue;
    }
    const under = below();
    // A see-through part over an unknown photo: its colour is unknown too.
    if (under === null) return null;
    colours.push(blendOver(color, Math.max(0, alpha), under));
  }
  return colours;
}

/** Of `colours`, the one the text reads worst on. */
function worstFor(textColor: string | undefined, colours: string[]): string {
  if (!textColor) return colours[0] ?? BLACK;
  return colours.reduce((worst, colour) => (contrastRatio(textColor, colour) < contrastRatio(textColor, worst) ? colour : worst));
}

/**
 * The colour seen through `layers[0..top)` at `area`; null when an image's
 * tone is unknown. Where several colours may show (a gradient), it is the one
 * `textColor` reads worst on.
 */
function colourBelow(scene: Scene, top: number, area: Area, sample: SampleImage | undefined, textColor?: string): string | null {
  const inner = middle(area);
  for (let i = top - 1; i >= 0; i -= 1) {
    const layer = scene.layers[i];
    if (!layer) continue;
    if (layer.type === "shape") {
      if (DECORATION.has(layer.style.kind ?? "rect")) continue;
      if (!(layer.style.opacity > 0) || !covers(layer, inner)) continue;
      // What is below is only worked out when a see-through part needs it, and then once.
      let under: string | null | undefined;
      const below = () => (under === undefined ? (under = colourBelow(scene, i, area, sample, textColor)) : under);
      const colours = shapeColours(layer, below);
      return colours === null ? null : worstFor(textColor, colours);
    }
    // An image layer without a photo draws nothing, so what is under it shows.
    if (layer.type === "image" && layer.assetId !== null && coversCentre(layer, area)) return imageTone(layer, area, sample);
  }
  return scene.background;
}

/**
 * The colour behind the text layer at `textIndex`: the topmost shape below it
 * that covers the text's middle 80% (translucent ones mixed with what is
 * under them; for a gradient, the stop the text reads worst on), an image
 * under its centre, or the background. Patterns, rings and blobs are
 * decoration and never count. Blend modes are not modelled: a blended shape
 * counts as if drawn normally. Null means the colour is not known, so
 * callers should assume the worst.
 */
export function backdropColor(scene: Scene, textIndex: number, sample?: SampleImage): string | null {
  const layer = scene.layers[textIndex];
  if (!layer) return null;
  const { x, y, width, height } = layer;
  return colourBelow(scene, textIndex, { x, y, width, height }, sample, layer.type === "text" ? layer.style.color : undefined);
}
const WHITE = "#ffffff";
const STEP = 0.05;
const MAX_STEPS = 17; // 0.85

/**
 * The lightest scrim that lifts the text to 4.5:1, or null when it already
 * reads. Light text gets a black scrim and dark text a white one, in 0.05
 * steps up to 0.85 (the most it ever gets, even when 4.5 is out of reach).
 * An unknown backdrop is taken to be the text's own colour.
 */
export function scrimFor(textColor: string, backdrop: string | null): { fill: string; opacity: number } | null {
  if (backdrop !== null && contrastRatio(textColor, backdrop) >= MIN_TEXT_CONTRAST) return null;
  const behind = backdrop ?? textColor;
  // Light text is the kind that contrasts more with black than with white.
  const fill = contrastRatio(textColor, BLACK) >= contrastRatio(textColor, WHITE) ? BLACK : WHITE;
  let opacity = STEP;
  for (let step = 1; step <= MAX_STEPS; step += 1) {
    // Whole steps, so 0.15 stays 0.15 rather than 0.15000000000000002.
    opacity = Math.round(step * STEP * 100) / 100;
    if (contrastRatio(textColor, blendOver(fill, opacity, behind)) >= MIN_TEXT_CONTRAST) break;
  }
  return { fill, opacity };
}

const SCRIM_PADDING = 0.02;
const SCRIM_RADIUS = 0.08;

function isScrim(layer: Layer): boolean {
  return layer.type === "shape" && layer.scrimFor !== undefined;
}

function scrimLayer(scene: Scene, text: TextLayer, scrim: { fill: string; opacity: number }): ShapeLayer {
  const ratio = RATIOS[scene.ratio];
  // The padding is a share of the canvas width on every side; y is a fraction of the height.
  const padX = SCRIM_PADDING;
  const padY = (SCRIM_PADDING * ratio.width) / ratio.height;
  const left = Math.max(0, text.x - padX);
  const top = Math.max(0, text.y - padY);
  const right = Math.min(1, text.x + text.width + padX);
  const bottom = Math.min(1, text.y + text.height + padY);
  return {
    id: `scrim-${text.id}`,
    type: "shape",
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
    style: { fill: scrim.fill, radius: SCRIM_RADIUS, opacity: scrim.opacity },
    scrimFor: text.id,
  };
}

/**
 * The scene with a scrim right below each text layer that needs one. Other
 * layers are passed through unchanged; scrims from an earlier run are
 * dropped first, so running it again adds nothing.
 */
export function withScrims(scene: Scene, sample?: SampleImage): Scene {
  const base: Scene = { ...scene, layers: scene.layers.filter((layer) => !isScrim(layer)) };
  const layers: Layer[] = [];
  base.layers.forEach((layer, index) => {
    // An empty text layer draws nothing, so a scrim would be a stray box.
    if (layer.type === "text" && layer.text.trim()) {
      const scrim = scrimFor(layer.style.color, backdropColor(base, index, sample));
      if (scrim) layers.push(scrimLayer(scene, layer, scrim));
    }
    layers.push(layer);
  });
  return { ...scene, layers };
}
