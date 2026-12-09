import type Konva from "konva";
import { IMAGE_SIZES } from "@/lib/channels/specs";
import { withScrims, type SampleImage } from "@/lib/design/contrast";
import { fitText, measureLine, type FitResult, type Measure } from "@/lib/design/fit";
import { fontStack, fontWeight } from "@/lib/design/fonts";
import { clipOutline } from "@/lib/design/layout/outline";
import type { Clip, Gradient, ImageLayer, Layer, LogoLayer, Ratio, Scene, ShapeLayer, TextLayer } from "@/lib/design/scene";

/**
 * Turns a scene into what Konva draws. Text is fitted once, at the export's
 * base size, and every view (thumbnail, editor, export) draws those same lines
 * scaled, so what someone sees is what is exported.
 */

/** The id of the rectangle every scene is drawn on. */
export const CANVAS_ID = "__canvas";

/** Export pixel ratio: the base size times this is the channel's image size. */
export const EXPORT_PIXEL_RATIO = 2;

/** The size scenes are laid out at: half the exported pixels. */
export function baseSize(ratio: Ratio): { width: number; height: number } {
  const size = IMAGE_SIZES[ratio];
  return { width: size.width / EXPORT_PIXEL_RATIO, height: size.height / EXPORT_PIXEL_RATIO };
}

export interface PreparedScene {
  scene: Scene;
  width: number;
  height: number;
  /** The fitted text for each text layer, by layer id. */
  text: Record<string, FitResult>;
  /**
   * Text layers that did not fit even at their smallest size: cut short with
   * "…", or (a button's label, which is never cut) drawn whole at its floor
   * size and past its box. Each needs shorter words or a bigger box.
   */
  truncated: string[];
  /** Button labels drawn below their minimum size to stay whole (those that did not fit even so are in `truncated` too). */
  shrunk: string[];
}

/**
 * The characters a text layer draws: its text, in capitals when its style
 * asks. Fitting, font loading and drawing all start from this, so the fit
 * measures exactly what is drawn (capitals are wider, and "ß" becomes "SS").
 */
export function drawnText(layer: TextLayer, language?: string): string {
  if (!layer.style.uppercase) return layer.text;
  try {
    return layer.text.toLocaleUpperCase(language);
  } catch {
    // A malformed language tag: capitals by the default rules rather than none.
    return layer.text.toUpperCase();
  }
}

/** The suffix of a colour wash laid over one image layer (`photo-wash` over `photo`). */
const WASH = "-wash";

/** The image a wash is laid over, by the wash's id; null for any other layer. */
export function washedImage(layer: Layer): string | null {
  return layer.type === "shape" && layer.id.endsWith(WASH) && layer.id.length > WASH.length ? layer.id.slice(0, -WASH.length) : null;
}

/**
 * The scene without washes over images that draw nothing (no photo, or one
 * that did not load), which would otherwise show as a floating tinted box.
 */
function withoutStrayWashes(scene: Scene, drawsImage: (layer: ImageLayer) => boolean): Scene {
  const images = new Map(scene.layers.flatMap((layer) => (layer.type === "image" ? [[layer.id, layer] as const] : [])));
  const layers = scene.layers.filter((layer) => {
    const target = washedImage(layer);
    if (target === null) return true;
    const image = images.get(target);
    return image === undefined || drawsImage(image);
  });
  return layers.length === scene.layers.length ? scene : { ...scene, layers };
}

/** Adds contrast scrims and fits every text layer. */
export function prepareScene(scene: Scene, measure: Measure, sample?: SampleImage): PreparedScene {
  const { width, height } = baseSize(scene.ratio);
  const withContrast = withScrims(
    withoutStrayWashes(scene, (image) => image.assetId !== null),
    sample,
  );
  const text: Record<string, FitResult> = {};
  for (const layer of withContrast.layers) {
    if (layer.type !== "text") continue;
    text[layer.id] = fitText(
      drawnText(layer, scene.language),
      { width: layer.width * width, height: layer.height * height },
      {
        family: fontStack(layer.style.font, layer.text, scene.language),
        weight: fontWeight(layer.style.font, layer.style.weight, layer.text, scene.language),
        size: layer.style.size * width,
        minSize: Math.min(layer.style.minSize, layer.style.size) * width,
        lineHeight: layer.style.lineHeight,
        maxLines: layer.style.maxLines,
        letterSpacing: layer.style.letterSpacing,
        outline: layer.style.outline,
        // A button's label or a badge (often a price) is never cut short: it shrinks a little further, or takes a second line, and is reported past that.
        whole: layer.slot === "cta" || layer.slot === "badge",
      },
      measure,
    );
  }
  const fits = Object.entries(text);
  const truncated = fits.filter(([, fit]) => fit.truncated || fit.overflow).map(([id]) => id);
  const shrunk = fits.filter(([, fit]) => fit.shrunk).map(([id]) => id);
  return { scene: hugText(withContrast, text, measure, width, height), width, height, text, truncated, shrunk };
}

/**
 * How far below its box's top a text's first line is drawn, in px, by its
 * vertical alignment. A label too long even at its floor (`overflow`) runs
 * past its box, so it is centred on the box (or grows upwards from its
 * bottom) rather than hanging off it. Drawing and scrims both use this.
 */
function textOffset(layer: TextLayer, fit: FitResult, boxHeight: number): number {
  const free = fit.overflow ? boxHeight - fit.height : Math.max(0, boxHeight - fit.height);
  return layer.style.verticalAlign === "middle" ? free / 2 : layer.style.verticalAlign === "bottom" ? free : 0;
}

/** How far a scrim reaches past its text, as a fraction of the canvas width. */
const SCRIM_PADDING = 0.02;

/**
 * Shrinks each scrim from its text's whole box to the lines actually drawn, so
 * a short headline in a tall box gets a band, not a slab.
 */
function hugText(scene: Scene, fits: Record<string, FitResult>, measure: Measure, width: number, height: number): Scene {
  const texts = new Map(scene.layers.flatMap((layer) => (layer.type === "text" ? [[layer.id, layer] as const] : [])));
  const layers = scene.layers.map((layer) => {
    if (layer.type !== "shape" || !layer.scrimFor) return layer;
    const text = texts.get(layer.scrimFor);
    const fit = text ? fits[text.id] : undefined;
    if (!text || !fit || fit.lines.length === 0) return layer;
    const font = { family: fontStack(text.style.font, text.text, scene.language), weight: fontWeight(text.style.font, text.style.weight, text.text, scene.language), size: fit.size };
    const extra = { letterSpacingPx: (text.style.letterSpacing ?? 0) * fit.size, outlinePx: (text.style.outline ?? 0) * fit.size };
    const widest = Math.min(text.width * width, Math.max(...fit.lines.map((line) => measureLine(line, font, measure, extra))));
    const boxX = text.x * width;
    const boxW = text.width * width;
    const left = text.style.align === "left" ? boxX : text.style.align === "right" ? boxX + boxW - widest : boxX + (boxW - widest) / 2;
    const top = text.y * height + textOffset(text, fit, text.height * height);
    const pad = SCRIM_PADDING * width;
    const x0 = Math.max(0, left - pad);
    const y0 = Math.max(0, top - pad);
    const x1 = Math.min(width, left + widest + pad);
    const y1 = Math.min(height, top + fit.height + pad);
    return { ...layer, x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height };
  });
  return { ...scene, layers };
}

/**
 * Konva attributes for one drawn node, in base-size pixels. Each kind maps to
 * one Konva class (see `SpecNode` and `konvaNode`), and `attrs` is passed to it
 * as it is, so the editor and the export cannot draw a layer differently.
 * There is one spec per layer, and `attrs.x`/`attrs.y` is always where the
 * node sits on the canvas: the editor moves a spec into its layer's group by
 * shifting just those two.
 */
export type NodeSpec =
  | { kind: "rect"; id: string; attrs: RectAttrs }
  | { kind: "ellipse"; id: string; attrs: EllipseAttrs }
  | { kind: "star"; id: string; attrs: StarAttrs }
  | { kind: "ring"; id: string; attrs: RingAttrs }
  | { kind: "blob"; id: string; attrs: BlobAttrs }
  | { kind: "pattern"; id: string; attrs: PatternAttrs }
  | { kind: "clipped"; id: string; attrs: ClippedAttrs }
  | { kind: "image"; id: string; attrs: ImageAttrs }
  | { kind: "text"; id: string; attrs: TextAttrs };

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Turning a node about its box's centre: its position is the centre and the offset pulls the drawing back. */
interface Turn {
  rotation?: number;
  offsetX?: number;
  offsetY?: number;
}

/** How a shape is filled, outlined and mixed. A gradient leaves `fill` out, since Konva would paint a solid fill first. */
interface Paint extends Turn {
  opacity: number;
  fill?: string;
  fillPriority?: "color" | "linear-gradient" | "radial-gradient";
  fillLinearGradientStartPoint?: { x: number; y: number };
  fillLinearGradientEndPoint?: { x: number; y: number };
  fillLinearGradientColorStops?: (number | string)[];
  fillRadialGradientStartPoint?: { x: number; y: number };
  fillRadialGradientEndPoint?: { x: number; y: number };
  fillRadialGradientStartRadius?: number;
  fillRadialGradientEndRadius?: number;
  fillRadialGradientColorStops?: (number | string)[];
  stroke?: string;
  strokeWidth?: number;
  globalCompositeOperation?: GlobalCompositeOperation;
}

interface RectAttrs extends Box, Paint {
  cornerRadius: number;
}
interface EllipseAttrs extends Paint {
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
}
interface StarAttrs extends Paint {
  x: number;
  y: number;
  numPoints: number;
  innerRadius: number;
  outerRadius: number;
}
interface RingAttrs extends Paint {
  x: number;
  y: number;
  innerRadius: number;
  outerRadius: number;
}
interface BlobAttrs extends Paint {
  x: number;
  y: number;
  /** Flat x, y pairs around the node's position. */
  points: number[];
  closed: true;
  tension: number;
}
interface PatternAttrs extends Box, Paint {
  /** Dot centres and radii, as flat x, y, r triples in the box's own pixels. */
  dots: number[];
  /** Bars and stripes, each a closed polygon of flat x, y pairs in the box's own pixels. */
  polys: number[][];
  sceneFunc: (context: Konva.Context, shape: Konva.Shape) => void;
}
/**
 * A shape or a photo cut to an outline (see `Clip`): drawn by a custom scene
 * function, since Konva has no node for these outlines. A photo is drawn
 * inside the outline, cropped as a covering photo is; a shape fills and
 * outlines it.
 */
interface ClippedAttrs extends Box, Paint {
  /** The outline as flat x, y pairs in the box's own pixels. */
  outline: number[];
  image?: CanvasImageSource;
  crop?: { x: number; y: number; width: number; height: number };
  sceneFunc: (context: Konva.Context, shape: Konva.Shape) => void;
  /** Picks follow the outline, not the picture's pixels. */
  hitFunc: (context: Konva.Context, shape: Konva.Shape) => void;
}
interface ImageAttrs extends Box, Turn {
  image: CanvasImageSource;
  crop?: { x: number; y: number; width: number; height: number };
  cornerRadius?: number;
}
interface TextAttrs extends Turn {
  x: number;
  y: number;
  width: number;
  text: string;
  fontFamily: string;
  fontStyle: string;
  fontSize: number;
  lineHeight: number;
  fill: string;
  align: string;
  wrap: "none";
  letterSpacing?: number;
  fillEnabled?: boolean;
  stroke?: string;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOpacity?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
}

export interface SceneImages {
  /** Loaded photos by asset id. */
  photos: Record<string, HTMLImageElement | ImageBitmap>;
  logo: HTMLImageElement | ImageBitmap | null;
}

function box(layer: Layer, width: number, height: number): Box {
  return { x: layer.x * width, y: layer.y * height, width: layer.width * width, height: layer.height * height };
}

function naturalSize(image: HTMLImageElement | ImageBitmap): { width: number; height: number } {
  return "naturalWidth" in image ? { width: image.naturalWidth, height: image.naturalHeight } : { width: image.width, height: image.height };
}

/**
 * Where in its frame a photo's focus point is drawn. An arch's dome takes
 * the top corners, so its focus sits a little below the middle: the crop
 * keeps more of the photo above the subject, and a face near the top of the
 * picture stays clear of the curve.
 */
export function focusPlace(layer: ImageLayer): { x: number; y: number } {
  return layer.style.clip?.kind === "arch" ? { x: 0.5, y: 0.55 } : { x: 0.5, y: 0.5 };
}

/** The part of the photo that fills the box without stretching, kept around the focus point, drawn at `place` in the box. */
export function coverCrop(
  image: { width: number; height: number },
  target: { width: number; height: number },
  focus: { x: number; y: number },
  place: { x: number; y: number } = { x: 0.5, y: 0.5 },
): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(target.width / image.width, target.height / image.height);
  const width = target.width / scale;
  const height = target.height / scale;
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  return {
    x: clamp(focus.x * image.width - width * place.x, image.width - width),
    y: clamp(focus.y * image.height - height * place.y, image.height - height),
    width,
    height,
  };
}

/** The box a contained image takes inside its layer, aligned as asked. */
export function containBox(
  image: { width: number; height: number },
  target: Box,
  align: "left" | "center" | "right",
): Box {
  const scale = Math.min(target.width / image.width, target.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const free = target.width - width;
  const x = target.x + (align === "left" ? 0 : align === "right" ? free : free / 2);
  return { x, y: target.y + (target.height - height) / 2, width, height };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * Where a box-shaped node goes so `rotation` turns it about the box's centre.
 * Unturned, it stays at the box's corner with no offset, as before rotation
 * existed. `top` moves the node's own origin down inside the box (for text
 * that is vertically aligned).
 */
function turned(area: Box, rotation: number | undefined, top = 0): { x: number; y: number } & Turn {
  if (!rotation) return { x: area.x, y: area.y + top };
  return {
    x: area.x + area.width / 2,
    y: area.y + area.height / 2,
    offsetX: area.width / 2,
    offsetY: area.height / 2 - top,
    rotation,
  };
}

/** A #rrggbb colour at `opacity`, as Konva colour stops take it. */
export function rgba(hex: string, opacity: number): string {
  if (!(opacity < 1)) return hex;
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, opacity)})`;
}

/**
 * Konva gradient attributes for a box `width` by `height`. `origin` is where
 * the box's top-left corner is in the node's own coordinates: (0, 0) for a
 * rectangle, minus half the box for nodes drawn about their centre.
 */
export function gradientPaint(gradient: Gradient, width: number, height: number, origin = { x: 0, y: 0 }): Partial<Paint> {
  const stops = gradient.stops
    .map((stop) => ({ at: clamp(Number.isFinite(stop.at) ? stop.at : 0, 0, 1), color: rgba(stop.color, stop.opacity ?? 1) }))
    // Konva (and the canvas) want the stops in order along the gradient.
    .sort((a, b) => a.at - b.at)
    .flatMap((stop) => [stop.at, stop.color]);
  if (gradient.type === "radial") {
    const center = { x: origin.x + (gradient.center?.x ?? 0.5) * width, y: origin.y + (gradient.center?.y ?? 0.5) * height };
    return {
      fillPriority: "radial-gradient",
      fillRadialGradientStartPoint: center,
      fillRadialGradientEndPoint: center,
      fillRadialGradientStartRadius: 0,
      fillRadialGradientEndRadius: (gradient.radius ?? 0.5) * Math.max(width, height),
      fillRadialGradientColorStops: stops,
    };
  }
  // The line runs through the centre at the angle, just long enough that its
  // ends reach the box's far corners (as a CSS linear-gradient does).
  const radians = ((gradient.angle ?? 90) * Math.PI) / 180;
  const dx = Math.cos(radians);
  const dy = Math.sin(radians);
  const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
  const cx = origin.x + width / 2;
  const cy = origin.y + height / 2;
  return {
    fillPriority: "linear-gradient",
    fillLinearGradientStartPoint: { x: cx - dx * half, y: cy - dy * half },
    fillLinearGradientEndPoint: { x: cx + dx * half, y: cy + dy * half },
    fillLinearGradientColorStops: stops,
  };
}

/** Fill, gradient, outline, opacity and blend for a shape layer whose box is `area`. */
function paint(layer: ShapeLayer, area: Box, canvasWidth: number, origin: { x: number; y: number }): Paint {
  const style = layer.style;
  const out: Paint = { opacity: style.opacity };
  if (style.gradient && style.gradient.stops.length > 0) Object.assign(out, gradientPaint(style.gradient, area.width, area.height, origin));
  else out.fill = style.fill;
  if (style.stroke && style.stroke.width > 0) {
    out.stroke = style.stroke.color;
    out.strokeWidth = style.stroke.width * canvasWidth;
  }
  if (style.blend && style.blend !== "normal") out.globalCompositeOperation = style.blend;
  return out;
}

/** A small seeded generator (mulberry32), so a blob's seed always draws the same blob. */
function seeded(seed: number): () => number {
  let state = Math.floor(seed) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BLOB_POINTS = 7;
const BLOB_TENSION = 0.45;

/**
 * A blob's outline: points round an ellipse at uneven angles and distances,
 * joined by a smooth curve. Kept a little inside the box, since the curve
 * swings slightly past its points.
 */
export function blobPoints(seed: number, width: number, height: number): number[] {
  const random = seeded(seed);
  const step = (2 * Math.PI) / BLOB_POINTS;
  const start = random() * step;
  const points: number[] = [];
  for (let i = 0; i < BLOB_POINTS; i += 1) {
    const angle = start + i * step + (random() - 0.5) * step * 0.5;
    const reach = 0.76 + random() * 0.18;
    points.push((Math.cos(angle) * reach * width) / 2, (Math.sin(angle) * reach * height) / 2);
  }
  return points;
}

const DEFAULT_SPACING = 0.03;
// Below this a full-canvas pattern would be thousands of marks, too many to redraw while dragging.
const MIN_SPACING = 0.008;

/**
 * The marks of a dot, line or grid pattern over a box, in the box's own
 * pixels. Dots and grid lines sit on a lattice centred in the box, so the
 * margins match; lines are 45° stripes, cut to the box when drawn.
 */
export function patternMarks(kind: "dots" | "lines" | "grid", width: number, height: number, spacingPx: number): { dots: number[]; polys: number[][] } {
  const mark = spacingPx / 5;
  const dots: number[] = [];
  const polys: number[][] = [];
  const lattice = (length: number) => {
    const count = Math.max(1, Math.floor((length - mark) / spacingPx) + 1);
    const first = (length - (count - 1) * spacingPx) / 2;
    return Array.from({ length: count }, (_, i) => first + i * spacingPx);
  };
  if (kind === "dots") {
    for (const y of lattice(height)) for (const x of lattice(width)) dots.push(x, y, mark / 2);
  } else if (kind === "grid") {
    const half = mark / 2;
    for (const x of lattice(width)) polys.push([x - half, 0, x + half, 0, x + half, height, x - half, height]);
    for (const y of lattice(height)) polys.push([0, y - half, width, y - half, width, y + half, 0, y + half]);
  } else {
    // Stripes x - y = c, spacingPx apart across their width, covering the box.
    const across = mark * Math.SQRT2;
    for (let c = -height; c < width; c += spacingPx * Math.SQRT2) {
      polys.push([c, 0, c + across, 0, c + across + height, height, c + height, height]);
    }
  }
  return { dots, polys };
}

/** Draws a pattern spec's marks as one path cut to its box, so a gradient fill runs across the whole pattern. */
export function drawPattern(context: Konva.Context, shape: Konva.Shape) {
  const { width, height, dots, polys } = shape.getAttrs() as PatternAttrs;
  context.save();
  context.beginPath();
  context.rect(0, 0, width, height);
  context.clip();
  context.beginPath();
  for (let i = 0; i + 2 < dots.length; i += 3) {
    const [x, y, r] = [dots[i] ?? 0, dots[i + 1] ?? 0, dots[i + 2] ?? 0];
    context.moveTo(x + r, y);
    context.arc(x, y, r, 0, Math.PI * 2, false);
  }
  for (const poly of polys) {
    context.moveTo(poly[0] ?? 0, poly[1] ?? 0);
    for (let i = 2; i + 1 < poly.length; i += 2) context.lineTo(poly[i] ?? 0, poly[i + 1] ?? 0);
    context.closePath();
  }
  context.fillStrokeShape(shape);
  context.restore();
}

/** Traces a clipped spec's outline as the current path. */
function traceOutline(context: Konva.Context, outline: number[]) {
  context.beginPath();
  if (outline.length < 6) return;
  context.moveTo(outline[0] ?? 0, outline[1] ?? 0);
  for (let i = 2; i + 1 < outline.length; i += 2) context.lineTo(outline[i] ?? 0, outline[i + 1] ?? 0);
  context.closePath();
}

/** Draws a clipped spec: the photo inside its outline, or the outline filled and stroked. */
export function drawClipped(context: Konva.Context, shape: Konva.Shape) {
  const { width, height, outline, image, crop } = shape.getAttrs() as ClippedAttrs;
  if (!image) {
    traceOutline(context, outline);
    context.fillStrokeShape(shape);
    return;
  }
  context.save();
  traceOutline(context, outline);
  context.clip();
  if (crop) context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  else context.drawImage(image, 0, 0, width, height);
  context.restore();
}

/** The hit area of a clipped spec: its outline, filled in the hit colour. */
export function hitClipped(context: Konva.Context, shape: Konva.Shape) {
  traceOutline(context, (shape.getAttrs() as ClippedAttrs).outline);
  context.fillStrokeShape(shape);
}

function clippedSpec(id: string, clip: Clip, area: Box, rotation: number | undefined, rest: Partial<ClippedAttrs> & Paint): NodeSpec {
  return {
    kind: "clipped",
    id,
    attrs: {
      ...rest,
      ...turned(area, rotation),
      width: area.width,
      height: area.height,
      outline: clipOutline(clip, area.width, area.height),
      sceneFunc: drawClipped,
      hitFunc: hitClipped,
    },
  };
}

function shapeSpec(layer: ShapeLayer, area: Box, canvasWidth: number): NodeSpec {
  const { style } = layer;
  const kind = style.kind ?? "rect";
  const rotation = style.rotation || undefined;
  if (style.clip) return clippedSpec(layer.id, style.clip, area, rotation, paint(layer, area, canvasWidth, { x: 0, y: 0 }));
  // Centred nodes turn about their own position; no key at all when unturned, so Konva sees nothing to validate.
  const centre = { x: area.x + area.width / 2, y: area.y + area.height / 2, ...(rotation ? { rotation } : {}) };
  // Nodes drawn about their centre see the box's corner at minus half its size.
  const centred = { x: -area.width / 2, y: -area.height / 2 };
  const short = Math.min(area.width, area.height);
  switch (kind) {
    case "rect":
      return {
        kind: "rect",
        id: layer.id,
        attrs: {
          ...paint(layer, area, canvasWidth, { x: 0, y: 0 }),
          ...turned(area, rotation),
          width: area.width,
          height: area.height,
          cornerRadius: style.radius * short,
        },
      };
    case "ellipse":
      return {
        kind: "ellipse",
        id: layer.id,
        attrs: { ...paint(layer, area, canvasWidth, centred), ...centre, radiusX: area.width / 2, radiusY: area.height / 2 },
      };
    case "burst": {
      const outerRadius = short / 2;
      return {
        kind: "star",
        id: layer.id,
        attrs: {
          ...paint(layer, area, canvasWidth, centred),
          ...centre,
          numPoints: Math.round(clamp(style.points ?? 16, 8, 40)),
          outerRadius,
          innerRadius: clamp(style.depth ?? 0.8, 0, 1) * outerRadius,
        },
      };
    }
    case "ring": {
      const outerRadius = short / 2;
      return {
        kind: "ring",
        id: layer.id,
        attrs: {
          ...paint(layer, area, canvasWidth, centred),
          ...centre,
          outerRadius,
          innerRadius: (1 - clamp(style.depth ?? 0.1, 0, 1)) * outerRadius,
        },
      };
    }
    case "blob":
      return {
        kind: "blob",
        id: layer.id,
        attrs: {
          ...paint(layer, area, canvasWidth, centred),
          ...centre,
          points: blobPoints(style.seed ?? 1, area.width, area.height),
          closed: true,
          tension: BLOB_TENSION,
        },
      };
    case "dots":
    case "lines":
    case "grid": {
      const spacing = Math.max(style.spacing ?? DEFAULT_SPACING, MIN_SPACING) * canvasWidth;
      // A pattern is many marks in one colour; an outline round each would only muddy it.
      const fill = paint(layer, area, canvasWidth, { x: 0, y: 0 });
      delete fill.stroke;
      delete fill.strokeWidth;
      return {
        kind: "pattern",
        id: layer.id,
        attrs: {
          ...fill,
          ...turned(area, rotation),
          width: area.width,
          height: area.height,
          ...patternMarks(kind, area.width, area.height, spacing),
          sceneFunc: drawPattern,
        },
      };
    }
  }
}

function imageSpec(layer: ImageLayer | LogoLayer, image: HTMLImageElement | ImageBitmap, area: Box): NodeSpec {
  const natural = naturalSize(image);
  const cover = layer.type === "image" && layer.style.fit === "cover";
  const align = layer.type === "logo" ? layer.style.align : "center";
  const drawn = cover ? area : containBox(natural, area, align);
  const crop = cover && layer.type === "image" ? coverCrop(natural, area, layer.style.focus, focusPlace(layer)) : undefined;
  const rotation = layer.type === "image" ? layer.style.rotation || undefined : undefined;
  const radius = layer.type === "image" ? (layer.style.radius ?? 0) : 0;
  const clip = layer.type === "image" ? layer.style.clip : undefined;
  // A photo cut to an outline fills its box as a covering photo does, then shows only inside the outline.
  if (clip) return clippedSpec(layer.id, clip, drawn, rotation, { opacity: 1, image, ...(crop ? { crop } : {}) });
  return {
    kind: "image",
    id: layer.id,
    attrs: {
      ...turned(drawn, rotation),
      width: drawn.width,
      height: drawn.height,
      image,
      ...(crop ? { crop } : {}),
      // Konva clips the photo to the rounded rectangle itself.
      ...(radius > 0 ? { cornerRadius: clamp(radius, 0, 0.5) * Math.min(drawn.width, drawn.height) } : {}),
    },
  };
}

function textSpec(layer: TextLayer, fit: FitResult, area: Box, canvasWidth: number, language?: string): NodeSpec {
  const { style } = layer;
  const offset = textOffset(layer, fit, area.height);
  const attrs: TextAttrs = {
    ...turned(area, style.rotation || undefined, offset),
    // No height: Konva would drop a last line that rounding puts a hair outside it.
    width: area.width,
    text: fit.lines.join("\n"),
    fontFamily: fontStack(style.font, layer.text, language),
    fontStyle: String(fontWeight(style.font, style.weight, layer.text, language)),
    fontSize: fit.size,
    lineHeight: style.lineHeight,
    fill: style.color,
    align: style.align,
    // The lines are already broken; Konva must not break them again.
    wrap: "none",
  };
  // Spacing and outline scale with the fitted size, as `fitText` measured them.
  if (style.letterSpacing) attrs.letterSpacing = style.letterSpacing * fit.size;
  if (style.outline && style.outline > 0) {
    attrs.fillEnabled = false;
    attrs.stroke = style.color;
    attrs.strokeWidth = style.outline * fit.size;
  }
  if (style.shadow && style.shadow.opacity > 0) {
    const blur = style.shadow.blur * canvasWidth;
    attrs.shadowColor = style.shadow.color;
    attrs.shadowOpacity = style.shadow.opacity;
    attrs.shadowBlur = blur;
    // Dropped a little below the letters, so it reads as a shadow rather than a glow.
    attrs.shadowOffsetX = 0;
    attrs.shadowOffsetY = blur / 4;
  }
  return { kind: "text", id: layer.id, attrs };
}

/** What to draw, bottom first: the background, then each layer that has something to show. */
export function nodeSpecs(prepared: PreparedScene, images: SceneImages): NodeSpec[] {
  const { width, height } = prepared;
  // An image whose asset is unknown or not loaded draws nothing, and neither does its wash.
  const scene = withoutStrayWashes(prepared.scene, (image) => image.assetId !== null && images.photos[image.assetId] !== undefined);
  const specs: NodeSpec[] = [
    // Not a layer id a template can use (those have no underscore), so it never clashes.
    { kind: "rect", id: CANVAS_ID, attrs: { x: 0, y: 0, width, height, fill: scene.background, cornerRadius: 0, opacity: 1 } },
  ];
  for (const layer of scene.layers) {
    const area = box(layer, width, height);
    switch (layer.type) {
      case "shape":
        specs.push(shapeSpec(layer, area, width));
        break;
      case "image": {
        const image = layer.assetId ? images.photos[layer.assetId] : undefined;
        if (image) specs.push(imageSpec(layer, image, area));
        break;
      }
      case "logo":
        if (images.logo) specs.push(imageSpec(layer, images.logo, area));
        break;
      case "text": {
        const fit = prepared.text[layer.id];
        if (fit && fit.lines.length > 0) specs.push(textSpec(layer, fit, area, width, prepared.scene.language));
        break;
      }
    }
  }
  return specs;
}
