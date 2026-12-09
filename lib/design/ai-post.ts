import { normalizeHex } from "@/lib/design/color";
import { cutoutKey } from "@/lib/design/cutout-key";
import type { DesignDoc } from "@/lib/design/document";
import { labelEms } from "@/lib/design/designs/label-width";
import { estimateLines } from "@/lib/design/layout/engine";
import { LOGO_MIN } from "@/lib/design/layout/rules";
import { RATIOS, type ImageLayer, type Layer, type LogoLayer, type Ratio, type Scene, type ShapeLayer, type TextLayer } from "@/lib/design/scene";
import type { Built, FrameKind, TemplateContent, TemplateLook } from "@/lib/design/template-kit";
import { AI_SHAPES, type AiBox, type AiFrame, type AiShape, type AiShapeKind, type AiText } from "@/lib/design/ai-post-schema";

/**
 * A finished post an image model made, rebuilt as layers a person can edit
 * (see ai-post-schema.ts for what is stored). The plate fills the canvas;
 * the post's own words are drawn by code in the boxes the vision model found,
 * in the brand's fonts and the colours the image model used; the real logo
 * goes in the logo's box; the button and badge are shapes with the post's
 * words on them. Every layer keeps the ids and slots the templates use, so
 * the editor moves, recolours and retypes them, and the rules every design
 * keeps (a readable logo, a framed button, words never cut) apply as ever.
 *
 * Pure, so the server's quality gate and the drawn scene place each part the
 * same way.
 */

/** The size of the frame to draw from the post's AI-made design, or null to draw its layout or template. */
export function aiFrameFor(doc: Pick<DesignDoc, "aiPost">, kind: FrameKind, ratio: Ratio): AiFrame | null {
  if (kind !== "single" || !doc.aiPost) return null;
  return doc.aiPost.frames[ratio] ?? null;
}

/** Every plate a design draws, for the image links the page needs. */
export function aiPlates(doc: Pick<DesignDoc, "aiPost">): string[] {
  return Object.values(doc.aiPost?.frames ?? {}).flatMap((frame) => (frame ? [frame.plate] : []));
}

// ---------------------------------------------------------------- reading the image

/** What the vision model read off the finished image (lib/ai/post-image.ts holds its schema). */
export const READ_ROLES = ["headline", "subline", "badge", "button", "logo", "product", "other_text"] as const;
export type ReadRole = (typeof READ_ROLES)[number];

export interface ReadElement {
  role: ReadRole;
  /** Fractions of the image, from its top left corner. */
  box: { x: number; y: number; width: number; height: number };
  lines: number;
  textColor: string | null;
  fill: string | null;
  align: "left" | "center" | "right";
  bold: boolean;
  uppercase: boolean;
  shape: AiShapeKind | null;
}

export interface LayoutReading {
  elements: ReadElement[];
}

/**
 * How an image of `image`'s shape lies on a canvas of `ratio` when it covers
 * it from the centre (as the plate is drawn): the share of the image's width
 * and height that shows, and where that part starts.
 */
export function coverCrop(image: { width: number; height: number }, ratio: Ratio): { x: number; y: number; width: number; height: number } {
  const imageRatio = image.width / image.height;
  const canvasRatio = RATIOS[ratio].width / RATIOS[ratio].height;
  if (!(imageRatio > 0) || !Number.isFinite(imageRatio)) return { x: 0, y: 0, width: 1, height: 1 };
  if (imageRatio > canvasRatio) {
    const width = canvasRatio / imageRatio;
    return { x: (1 - width) / 2, y: 0, width, height: 1 };
  }
  const height = imageRatio / canvasRatio;
  return { x: 0, y: (1 - height) / 2, width: 1, height };
}

type Rect = { x: number; y: number; width: number; height: number };

/** A box read off the image, in fractions of the canvas it covers. */
function onCanvas(box: Rect, crop: Rect): Rect {
  return {
    x: (box.x - crop.x) / crop.width,
    y: (box.y - crop.y) / crop.height,
    width: box.width / crop.width,
    height: box.height / crop.height,
  };
}

const round = (value: number) => Math.round(value * 1e4) / 1e4;
/** A hair past the edge is the vision model's rounding, not a part off the canvas. */
const EDGE_SLACK = 0.015;
const MARGIN = 0.03;

const outside = (box: Rect) => box.x < -EDGE_SLACK || box.y < -EDGE_SLACK || box.x + box.width > 1 + EDGE_SLACK || box.y + box.height > 1 + EDGE_SLACK;

function clampBox(box: Rect): AiBox {
  const x = Math.min(Math.max(0, box.x), 0.99);
  const y = Math.min(Math.max(0, box.y), 0.99);
  return {
    x: round(x),
    y: round(y),
    width: round(Math.max(0.01, Math.min(1 - x, box.width - (x - box.x)))),
    height: round(Math.max(0.01, Math.min(1 - y, box.height - (y - box.y)))),
  };
}

const union = (boxes: Rect[]): Rect => {
  const x0 = Math.min(...boxes.map((box) => box.x));
  const y0 = Math.min(...boxes.map((box) => box.y));
  const x1 = Math.max(...boxes.map((box) => box.x + box.width));
  const y1 = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

const areaOf = (box: Rect) => Math.max(0, box.width) * Math.max(0, box.height);

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** How much of the smaller of two boxes the other covers. */
export function overlapShare(a: Rect, b: Rect): number {
  const smaller = Math.min(areaOf(a), areaOf(b));
  return smaller > 0 ? overlapArea(a, b) / smaller : 0;
}

const hex = (value: string | null, fallback: string) => (value ? (normalizeHex(value) ?? fallback) : fallback);

/** What the post needs on its graphic: the gate refuses an image that has no place for one of them. */
export interface PostNeeds {
  subline: boolean;
  button: boolean;
  badge: boolean;
  logo: boolean;
  /** The real product is drawn back on the plate: the image must show where it stands. */
  product?: boolean;
}

/**
 * The frame for one size from what the vision model read: its boxes mapped
 * from the image onto the canvas the plate covers, parts read in pieces
 * (a headline on two lines) joined, and the logo, when the image shows none
 * but the brand has one, given a free corner. Returns why not instead when
 * the image cannot be rebuilt: a part the post needs is missing, a part lies
 * off the canvas, or there is no clear corner for the logo.
 */
export function frameFromReading(
  reading: LayoutReading,
  image: { width: number; height: number },
  ratio: Ratio,
  plate: string,
  needs: PostNeeds,
): { frame: AiFrame } | { reason: string } {
  const crop = coverCrop(image, ratio);
  const byRole = (role: ReadRole) => reading.elements.filter((element) => element.role === role && element.box.width > 0 && element.box.height > 0);
  const mapped = (elements: ReadElement[]) => elements.map((element) => onCanvas(element.box, crop));
  for (const role of ["headline", "subline", "badge", "button", "logo"] as const) {
    if (mapped(byRole(role)).some(outside)) return { reason: `the ${role} lies off the canvas at ${ratio}` };
  }

  const text = (role: "headline" | "subline", fallback: string): AiText | null => {
    const found = byRole(role);
    if (found.length === 0) return null;
    const first = found[0]!;
    const lines = Math.min(6, Math.max(1, found.reduce((sum, element) => sum + Math.max(1, Math.round(element.lines) || 1), 0)));
    return {
      box: clampBox(union(mapped(found))),
      color: hex(first.textColor, fallback),
      align: first.align,
      bold: first.bold,
      uppercase: first.uppercase,
      lines,
    };
  };
  const shape = (role: "button" | "badge"): AiShape | null => {
    const found = byRole(role);
    if (found.length === 0) return null;
    // The largest, when it was read twice.
    const element = [...found].sort((a, b) => areaOf(b.box) - areaOf(a.box))[0]!;
    const fill = hex(element.fill, "#141414");
    return {
      box: clampBox(onCanvas(element.box, crop)),
      shape: element.shape && (AI_SHAPES as readonly string[]).includes(element.shape) ? element.shape : role === "button" ? "pill" : "circle",
      fill,
      color: hex(element.textColor, readableOn(fill)),
      uppercase: element.uppercase,
    };
  };

  const headline = text("headline", "#141414");
  if (!headline) return { reason: `no headline was found at ${ratio}` };
  const subline = text("subline", headline.color);
  const button = shape("button");
  const badge = shape("badge");
  if (needs.subline && !subline) return { reason: `no subline was found at ${ratio}` };
  if (needs.button && !button) return { reason: `no button was found at ${ratio}` };
  if (needs.badge && !badge) return { reason: `no badge was found at ${ratio}` };

  let product: AiBox | undefined;
  if (needs.product) {
    const found = mapped(byRole("product"));
    if (found.length === 0) return { reason: `no product was found at ${ratio}` };
    const whole = union(found);
    // Drawn whole: a product the image cut at the edge would be cut on the post too.
    if (outside(whole)) return { reason: `the product lies off the canvas at ${ratio}` };
    product = clampBox(whole);
  }

  let logo: AiBox | undefined;
  if (needs.logo) {
    // Where the image put it, at least at its readable size and clear of every other part; else a free corner.
    const others = [headline.box, subline?.box, button?.box, badge?.box, ...mapped(byRole("product"))];
    const read = byRole("logo");
    const grown = read.length ? readableLogoBox(union(mapped(read)), ratio) : null;
    logo = grown && !outside(grown) && clearOf(grown, others) ? clampBox(grown) : (slidClear(grown, others) ?? freeCorner(ratio, others) ?? freeEdge(ratio, others) ?? undefined);
    if (!logo) return { reason: `no clear place for the logo at ${ratio}` };
  }
  return {
    frame: {
      plate,
      headline,
      ...(subline ? { subline } : {}),
      ...(button ? { button } : {}),
      ...(badge ? { badge } : {}),
      ...(logo ? { logo } : {}),
      ...(product ? { product } : {}),
    },
  };
}

/** White or near-black, whichever reads on a fill. */
function readableOn(fill: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? "#141414" : "#ffffff";
}

/** The least box a logo is drawn in, as fractions of this canvas (LOGO_MIN of its short side). */
function logoMinimum(ratio: Ratio): { w: number; h: number } {
  const { width: rw, height: rh } = RATIOS[ratio];
  const short = Math.min(rw, rh);
  return { w: (LOGO_MIN.w * short) / rw, h: (LOGO_MIN.h * short) / rh };
}

/** A logo's box grown to its readable size, kept to the corner it is nearest. */
function readableLogoBox(box: Rect, ratio: Ratio): Rect {
  const least = logoMinimum(ratio);
  const width = Math.max(box.width, least.w);
  const height = Math.max(box.height, least.h);
  const right = box.x + box.width / 2 > 0.5;
  const bottom = box.y + box.height / 2 > 0.5;
  return { x: right ? box.x + box.width - width : box.x, y: bottom ? box.y + box.height - height : box.y, width, height };
}

const clearOf = (box: Rect, taken: (Rect | undefined)[]) => taken.every((other) => !other || overlapArea(box, other) === 0);

/** The logo slid the least way (across or up and down) to touch none of `taken`, inside the margins; null when it cannot. */
function slidClear(box: Rect | null, taken: (Rect | undefined)[]): AiBox | null {
  if (!box) return null;
  const others = taken.filter((other): other is Rect => other !== undefined);
  const hits = others.filter((other) => overlapArea(box, other) > 0);
  const moves = hits.flatMap((other) => [
    { dx: other.x - (box.x + box.width) - GAP_LOGO, dy: 0 },
    { dx: other.x + other.width + GAP_LOGO - box.x, dy: 0 },
    { dx: 0, dy: other.y - (box.y + box.height) - GAP_LOGO },
    { dx: 0, dy: other.y + other.height + GAP_LOGO - box.y },
  ]);
  const fits = (moved: Rect) => moved.x >= MARGIN - EDGE_SLACK && moved.y >= MARGIN - EDGE_SLACK && moved.x + moved.width <= 1 - MARGIN + EDGE_SLACK && moved.y + moved.height <= 1 - MARGIN + EDGE_SLACK && clearOf(moved, others);
  const best = moves
    .map(({ dx, dy }) => ({ ...box, x: box.x + dx, y: box.y + dy }))
    .filter(fits)
    .sort((a, b) => Math.abs(a.x - box.x) + Math.abs(a.y - box.y) - (Math.abs(b.x - box.x) + Math.abs(b.y - box.y)))[0];
  return best ? clampBox(best) : null;
}
const GAP_LOGO = 0.012;

/** A free place along the canvas's edges for a logo at its readable size (corners first, then between them); null when none. */
function freeEdge(ratio: Ratio, taken: (Rect | undefined)[]): AiBox | null {
  const { w, h } = logoMinimum(ratio);
  const others = taken.filter((box): box is Rect => box !== undefined);
  const spots: Rect[] = [];
  for (let step = 0; step <= 10; step++) {
    const along = MARGIN + ((1 - 2 * MARGIN - w) * step) / 10;
    const down = MARGIN + ((1 - 2 * MARGIN - h) * step) / 10;
    spots.push({ x: along, y: MARGIN, width: w, height: h }, { x: along, y: 1 - MARGIN - h, width: w, height: h });
    spots.push({ x: MARGIN, y: down, width: w, height: h }, { x: 1 - MARGIN - w, y: down, width: w, height: h });
  }
  const free = spots.find((spot) => others.every((box) => overlapArea(spot, box) === 0));
  return free ? clampBox(free) : null;
}

/** A corner where a logo at its readable size touches none of `taken`; null when every corner is taken. */
function freeCorner(ratio: Ratio, taken: (Rect | undefined)[]): AiBox | null {
  const { width: rw, height: rh } = RATIOS[ratio];
  const short = Math.min(rw, rh);
  const { w, h } = logoMinimum(ratio);
  const mx = (0.045 * short) / rw;
  const my = (0.045 * short) / rh;
  const corners: Rect[] = [
    { x: mx, y: my, width: w, height: h },
    { x: 1 - mx - w, y: my, width: w, height: h },
    { x: mx, y: 1 - my - h, width: w, height: h },
    { x: 1 - mx - w, y: 1 - my - h, width: w, height: h },
  ];
  const others = taken.filter((box): box is Rect => box !== undefined);
  const free = corners.find((corner) => others.every((box) => overlapArea(corner, box) === 0));
  return free ? clampBox(free) : null;
}

// ---------------------------------------------------------------- from the art director's layout

const textOf = (scene: Scene, id: string): TextLayer | null => {
  const found = scene.layers.find((layer) => layer.id === id);
  return found?.type === "text" && found.text.trim() !== "" ? found : null;
};
const shapeOf = (scene: Scene, id: string): ShapeLayer | null => {
  const found = scene.layers.find((layer) => layer.id === id);
  return found?.type === "shape" ? found : null;
};

/**
 * A text layer's box drawn tight around its lines (as the engine set them),
 * kept where its alignment holds it, and how many lines that is: what an
 * AiText needs to set the words at the engine's own size.
 */
function tightText(layer: TextLayer, ratio: Ratio): AiText {
  const t = tall(ratio);
  const words = cased(layer.text, layer.style.uppercase === true);
  const lines = Math.min(6, Math.max(1, estimateLines(words, layer.style.size, layer.width * 0.96)));
  const height = Math.min(layer.height, (lines * layer.style.size * layer.style.lineHeight) / t);
  const y = layer.style.verticalAlign === "bottom" ? layer.y + layer.height - height : layer.style.verticalAlign === "middle" ? layer.y + (layer.height - height) / 2 : layer.y;
  return {
    box: clampBox({ x: layer.x, y, width: layer.width, height }),
    color: hex(layer.style.color, "#141414"),
    align: layer.style.align,
    bold: layer.style.weight === 700,
    uppercase: layer.style.uppercase === true,
    lines,
  };
}

function shapeKind(style: ShapeLayer["style"]): AiShapeKind {
  if (style.kind === "ellipse") return "circle";
  if (style.kind === "burst") return "burst";
  return style.radius >= 0.45 ? "pill" : style.radius >= 0.15 ? "rounded" : "rect";
}

const boxOf = (layer: { x: number; y: number; width: number; height: number }): AiBox => clampBox(layer);

/**
 * One size of the post from the art director's composed layout at that size
 * (lib/design/compose.ts, with the post's words): the boxes of the headline,
 * the subline, the button, the badge, the logo and the product as the layout
 * engine placed them (so every layout rule holds: nothing cut, a readable
 * logo, the badge off the product), their colours and how they are set. The
 * picture is made for these places afterwards. Why not, when the layout has
 * no headline, or its photo lies under the words (a full-bleed photo is a
 * background, not a product standing in a scene).
 */
export function frameFromScene(scene: Scene, plate: string, accent: string, withProduct = true): { frame: AiFrame } | { reason: string } {
  const ratio = scene.ratio;
  const headlineLayer = textOf(scene, "headline");
  if (!headlineLayer) return { reason: `the layout has no headline at ${ratio}` };
  const headline = tightText(headlineLayer, ratio);
  const sublineLayer = textOf(scene, "subhead");
  const subline = sublineLayer ? tightText(sublineLayer, ratio) : undefined;
  const shape = (shapeId: string, textId: string, role: "button" | "badge"): AiShape | undefined => {
    const label = textOf(scene, textId);
    if (!label) return undefined;
    const body = shapeOf(scene, shapeId);
    const fill = hex(body?.style.fill ?? null, hex(accent, "#141414"));
    return {
      box: boxOf(body ?? label),
      shape: body ? shapeKind(body.style) : role === "button" ? "pill" : "rounded",
      fill,
      color: hex(label.style.color, readableOn(fill)),
      uppercase: label.style.uppercase === true,
    };
  };
  const button = shape("cta-button", "cta", "button");
  const badge = shape("badge-shape", "badge", "badge");
  const logoLayer = scene.layers.find((layer) => layer.type === "logo");
  const logo = logoLayer ? boxOf(logoLayer) : undefined;
  const photo = withProduct ? scene.layers.find((layer): layer is ImageLayer => layer.type === "image" && layer.slot === "photo" && layer.assetId !== null) : undefined;
  const words = [headline.box, subline?.box, button?.box, badge?.box].filter((box): box is AiBox => box !== undefined);
  const taken = [...words, ...(logo ? [logo] : [])];
  let product: AiBox | undefined;
  if (photo) {
    product = boxOf(photo);
    if (areaOf(product) > 0.7 || words.some((box) => overlapShare(box, product!) > 0.2)) {
      // A full-bleed photo is the layout's background: in a scene the product stands in the largest place the words leave free.
      const free = freeProductBox(ratio, taken);
      if (!free) return { reason: `the layout's photo lies under its words at ${ratio}` };
      product = free;
    }
  } else if (withProduct) {
    // A layout with no photo at this size (a poster of words): the product still stands in the largest place they leave free.
    const free = freeProductBox(ratio, taken);
    if (!free) return { reason: `the layout leaves no place for the product at ${ratio}` };
    product = free;
  }
  return {
    frame: {
      plate,
      headline,
      ...(subline ? { subline } : {}),
      ...(button ? { button } : {}),
      ...(badge ? { badge } : {}),
      ...(logo ? { logo } : {}),
      ...(product ? { product } : {}),
    },
  };
}

/**
 * The largest box (square in pixels, from half the canvas's short side down
 * to a fifth) inside the margins that touches none of `taken` with a little
 * air, the lowest of those (a product stands on something); null when none.
 */
export function freeProductBox(ratio: Ratio, taken: Rect[]): AiBox | null {
  const t = tall(ratio);
  const short = Math.min(1, t);
  const AIR = 0.02;
  for (let side = 0.5 * short; side >= 0.2 * short - 1e-9; side -= 0.05 * short) {
    const width = side;
    const height = side / t;
    const spots: Rect[] = [];
    for (let i = 0; i <= 16; i++) {
      for (let j = 0; j <= 16; j++) {
        const x = MARGIN + ((1 - 2 * MARGIN - width) * i) / 16;
        const y = MARGIN + ((1 - 2 * MARGIN - height) * j) / 16;
        if (x < 0 || y < 0) continue;
        const spot = { x, y, width, height };
        const grown = { x: x - AIR, y: y - AIR / t, width: width + 2 * AIR, height: height + (2 * AIR) / t };
        if (taken.every((box) => overlapArea(grown, box) === 0)) spots.push(spot);
      }
    }
    if (spots.length) {
      // The lowest, then the one nearest the middle across.
      const best = spots.sort((a, b) => b.y - a.y || Math.abs(a.x + a.width / 2 - 0.5) - Math.abs(b.x + b.width / 2 - 0.5))[0]!;
      return clampBox(best);
    }
  }
  return null;
}

/**
 * Where a contact shadow goes under a product drawn "contain" in `box`, for an
 * image `aspect` (width / height) wide: a flat ellipse at the foot of the
 * picture as drawn, a little narrower than it.
 */
export function contactShadow(box: AiBox, ratio: Ratio, aspect: number): AiBox {
  const t = tall(ratio);
  // The product as drawn: the box's width or height, whichever binds, centred.
  const boxAspect = box.width / (box.height * t);
  const drawnW = aspect >= boxAspect ? box.width : box.height * t * aspect;
  const drawnH = aspect >= boxAspect ? box.width / aspect / t : box.height;
  const foot = box.y + box.height / 2 + drawnH / 2;
  const width = drawnW * 0.86;
  const height = Math.max(0.012, (drawnW * 0.12) / t);
  return clampBox({ x: box.x + box.width / 2 - width / 2, y: foot - height * 0.55, width, height });
}

// ---------------------------------------------------------------- placing the parts

/** Canvas height in units of its width. */
const tall = (ratio: Ratio) => RATIOS[ratio].height / RATIOS[ratio].width;

const HEADLINE_LINE = 1.1;
const SUBLINE_LINE = 1.25;
/** The smallest headline and subline, as fractions of the canvas width: smaller would not be read on a phone. */
const HEADLINE_FLOOR = 0.032;
const SUBLINE_FLOOR = 0.022;
const LABEL_FLOOR = 0.02;
/** A button's or pill badge's label keeps this share of the shape's width off each end (template-kit's button). */
const BUTTON_INSET = 0.12;
const PILL_INSET = 0.1;
/** A round badge's words keep to its middle. */
const ROUND_INSET = 0.15;
/** The widest a button or badge may grow to fit its label. */
const MAX_SHAPE_WIDTH = 1 - 2 * MARGIN;
/** Parts overlapping by more than this share of the smaller one are not a design. */
const MAX_OVERLAP = 0.3;

interface PlacedText {
  box: Rect;
  text: string;
  size: number;
  minSize: number;
  maxLines: number;
  lineHeight: number;
}

interface PlacedShape {
  shape: Rect;
  label: PlacedText;
}

export interface PlacedParts {
  headline: PlacedText | null;
  subhead: PlacedText | null;
  button: PlacedShape | null;
  badge: PlacedShape | null;
  logo: Rect | null;
  /** What keeps the words from fitting or the parts from standing clear, plainly; empty when all is well. */
  problems: string[];
}

const cased = (text: string, uppercase: boolean) => (uppercase ? text.toUpperCase() : text);

/**
 * Whether `text` fits a box `width` × `height` (in canvas widths) at some size
 * from `size` down to `minSize`, in at most `maxLines` lines. An estimate
 * from character widths (label-width.ts), leaning wide like the layouts'.
 */
export function fitsBox(text: string, width: number, height: number, size: number, minSize: number, maxLines: number, lineHeight: number): boolean {
  if (text.trim() === "") return true;
  if (!(size > 0) || !(minSize > 0)) return false;
  for (let current = size; ; current = Math.max(minSize, current * 0.96)) {
    const lines = estimateLines(text, current, width * 0.96);
    if (lines <= maxLines && lines * current * lineHeight <= height * 1.04) return true;
    if (current <= minSize) return false;
  }
}

function placeText(spec: AiText, text: string, ratio: Ratio, kind: "headline" | "subline"): { placed: PlacedText; fits: boolean } {
  const lineHeight = kind === "headline" ? HEADLINE_LINE : SUBLINE_LINE;
  const floor = kind === "headline" ? HEADLINE_FLOOR : SUBLINE_FLOOR;
  const t = tall(ratio);
  const words = cased(text, spec.uppercase);
  const size = Math.min(kind === "headline" ? 0.16 : 0.07, (spec.box.height * t) / (spec.lines * lineHeight));
  const attempt = (box: Rect, minSize: number) => {
    const maxLines = Math.min(6, spec.lines + 1);
    const placed = { box, text, size: round(size), minSize: round(Math.min(size, minSize)), maxLines, lineHeight };
    return { placed, fits: fitsBox(words, box.width, box.height * t, size, Math.min(size, minSize), maxLines, lineHeight) };
  };
  // The image set its own words; ours may run longer. Rather than give up: smaller (never below the floor),
  // then a taller box (downwards), then a wider one (away from its aligned side), all inside the margins.
  const tries = [
    attempt(spec.box, Math.max(floor, size * 0.55)),
    attempt(spec.box, floor),
    attempt(taller(spec.box, 1.5), floor),
    attempt(wider(taller(spec.box, 1.5), spec.align, 1.4), floor),
    attempt(wider(taller(spec.box, 2), spec.align, 2), floor),
  ];
  return tries.find((tried) => tried.fits) ?? tries[0]!;
}

/** The box made up to `factor` times taller, downwards, within the margins. */
function taller(box: Rect, factor: number): Rect {
  const height = Math.min(box.height * factor, 1 - MARGIN - box.y);
  return { ...box, height: round(Math.max(box.height, height)) };
}

/** The box made up to `factor` times wider away from its aligned side (both ways when centred), within the margins. */
function wider(box: Rect, align: "left" | "center" | "right", factor: number): Rect {
  const width = Math.min(box.width * factor, 1 - 2 * MARGIN);
  const x = align === "left" ? box.x : align === "right" ? box.x + box.width - width : box.x + box.width / 2 - width / 2;
  const kept = Math.min(Math.max(MARGIN, x), 1 - MARGIN - width);
  return { ...box, x: round(kept), width: round(Math.max(box.width, width)) };
}

/** A box `width` wide about the same centre, kept inside the margins. */
function widened(box: Rect, width: number): Rect {
  const w = Math.min(MAX_SHAPE_WIDTH, Math.max(box.width, width));
  const centre = box.x + box.width / 2;
  const x = Math.min(Math.max(MARGIN, centre - w / 2), 1 - MARGIN - w);
  return { ...box, x: round(Math.max(0, x)), width: round(w) };
}

const isRound = (kind: AiShapeKind) => kind === "circle" || kind === "burst";

function placeShape(spec: AiShape, text: string, ratio: Ratio, role: "button" | "badge"): { placed: PlacedShape; fits: boolean } {
  const t = tall(ratio);
  const label = cased(text, spec.uppercase);
  if (role === "badge" && isRound(spec.shape)) {
    // Square in pixels, about the read box's centre, big enough for its words on two lines; grown (up to a third
    // of the width, kept inside the margins) when they would not fit, then on three lines.
    const start = Math.max(spec.box.width, spec.box.height * t);
    const cx = spec.box.x + spec.box.width / 2;
    const cy = spec.box.y + spec.box.height / 2;
    const round_ = (diameter: number, lines: number) => {
      const d = Math.min(diameter, 1 - 2 * MARGIN, (1 - 2 * MARGIN * t) * t);
      const inner = d * (1 - 2 * ROUND_INSET) * (spec.shape === "burst" ? 0.9 : 1);
      const size = Math.min(0.08, d * 0.24);
      const minSize = Math.min(size, Math.max(LABEL_FLOOR, size * 0.6));
      const x = Math.min(Math.max(MARGIN, cx - d / 2), 1 - MARGIN - d);
      const y = Math.min(Math.max(MARGIN, cy - d / t / 2), 1 - MARGIN - d / t);
      const shape = { x: round(x), y: round(y), width: round(d), height: round(d / t) };
      const inset = (d - inner) / 2;
      const box = { x: round(shape.x + inset), y: round(shape.y + inset / t), width: round(inner), height: round(shape.height - (2 * inset) / t) };
      const fits = fitsBox(label, inner, box.height * t, size, minSize, lines, 1.05);
      return { placed: { shape, label: { box, text, size: round(size), minSize: round(minSize), maxLines: lines, lineHeight: 1.05 } }, fits };
    };
    const tries = [start, start * 1.2, start * 1.45, Math.max(start, 0.34)].flatMap((d) => [round_(d, 2), round_(d, 3)]);
    return tries.find((tried) => tried.fits) ?? tries[0]!;
  }
  const height = spec.box.height * t;
  const size = Math.min(0.06, Math.max(LABEL_FLOOR, height * (role === "button" ? 0.42 : 0.45)));
  const minSize = Math.min(size, Math.max(LABEL_FLOOR, size * 0.75));
  const inset = role === "button" ? BUTTON_INSET : PILL_INSET;
  // Wide enough for the label at its starting size, or failing that at its smallest.
  const need = (at: number) => (labelEms(label) * at) / (1 - 2 * inset);
  const shape = widened(spec.box, need(size) <= MAX_SHAPE_WIDTH ? need(size) : need(minSize));
  const box = { x: round(shape.x + shape.width * inset), y: shape.y, width: round(shape.width * (1 - 2 * inset)), height: shape.height };
  const fits = need(minSize) <= MAX_SHAPE_WIDTH + 1e-9 && fitsBox(label, box.width, height, size, minSize, 1, 1.1);
  if (fits) return { placed: { shape, label: { box, text, size: round(size), minSize: round(minSize), maxLines: 1, lineHeight: 1.1 } }, fits };
  // Too long for one line: a shape tall enough for two, as wide as half the label needs, kept inside the margins.
  const floorSize = Math.max(LABEL_FLOOR, Math.min(size, minSize));
  const twoHigh = Math.max(spec.box.height * 1.9, (floorSize * 2 * 1.15 + 0.02) / t);
  const two = widened({ ...spec.box, height: twoHigh }, Math.min(MAX_SHAPE_WIDTH, need(floorSize) / 2 + 0.04));
  const twoY = Math.min(Math.max(MARGIN, spec.box.y + spec.box.height / 2 - twoHigh / 2), 1 - MARGIN - twoHigh);
  const twoShape = { ...two, y: round(twoY), height: round(twoHigh) };
  const twoBox = { x: round(twoShape.x + twoShape.width * inset), y: twoShape.y, width: round(twoShape.width * (1 - 2 * inset)), height: twoShape.height };
  const twoFits = fitsBox(label, twoBox.width, twoBox.height * t, floorSize, floorSize, 2, 1.1);
  if (twoFits) return { placed: { shape: twoShape, label: { box: twoBox, text, size: round(floorSize), minSize: round(floorSize), maxLines: 2, lineHeight: 1.1 } }, fits: true };
  return { placed: { shape, label: { box, text, size: round(size), minSize: round(minSize), maxLines: 1, lineHeight: 1.1 } }, fits: false };
}

const present = (value: string | null | undefined): value is string => typeof value === "string" && value.trim() !== "";

/**
 * Where each part of one size goes with these words, and what keeps it from
 * being a design: words that would not fit even at their smallest size, a
 * part the words need but the image has no place for, or parts that overlap.
 */
export function placeParts(frame: AiFrame, ratio: Ratio, content: TemplateContent, hasLogo: boolean): PlacedParts {
  const problems: string[] = [];
  const textPart = (spec: AiText | undefined, value: string, kind: "headline" | "subline") => {
    if (!present(value)) return null;
    if (!spec) {
      problems.push(`no place for the ${kind}`);
      return null;
    }
    const { placed, fits } = placeText(spec, value, ratio, kind);
    if (!fits) problems.push(`${kind} too long for its place`);
    return placed;
  };
  const shapePart = (spec: AiShape | undefined, value: string | null, role: "button" | "badge") => {
    if (!present(value)) return null;
    if (!spec) {
      problems.push(`no place for the ${role}`);
      return null;
    }
    const { placed, fits } = placeShape(spec, value, ratio, role);
    if (!fits) problems.push(role === "button" ? "button label too wide" : "badge too long for its place");
    return placed;
  };
  const headline = textPart(frame.headline, content.headline, "headline");
  const subhead = textPart(frame.subline, content.subhead, "subline");
  const button = shapePart(frame.button, content.cta, "button");
  const badge = shapePart(frame.badge, content.badge, "badge");
  const logo = hasLogo ? (frame.logo ?? null) : null;
  if (hasLogo && !logo) problems.push("no place for the logo");

  // Grown words may now run into the next part: each part, in order of importance, is moved just clear of the
  // ones before it (below them, else above), when there is room for it inside the margins.
  const movable: { name: string; get: () => Rect; shift: (dy: number) => void }[] = [];
  const shiftText = (placed: PlacedText) => (dy: number) => {
    placed.box = { ...placed.box, y: round(placed.box.y + dy) };
  };
  const shiftShape = (placed: PlacedShape) => (dy: number) => {
    placed.shape = { ...placed.shape, y: round(placed.shape.y + dy) };
    placed.label = { ...placed.label, box: { ...placed.label.box, y: round(placed.label.box.y + dy) } };
  };
  if (headline) movable.push({ name: "headline", get: () => headline.box, shift: shiftText(headline) });
  if (subhead) movable.push({ name: "subline", get: () => subhead.box, shift: shiftText(subhead) });
  if (badge) movable.push({ name: "badge", get: () => badge.shape, shift: shiftShape(badge) });
  if (button) movable.push({ name: "button", get: () => button.shape, shift: shiftShape(button) });
  const GAP = 0.012;
  for (let i = 1; i < movable.length; i++) {
    const part = movable[i]!;
    const fixed = [...movable.slice(0, i).map((other) => other.get()), ...(logo ? [logo] : [])];
    const box = part.get();
    const blocking = fixed.filter((other) => overlapArea(box, other) > 0);
    if (blocking.length === 0) continue;
    const clear = (dy: number) => {
      const moved = { ...box, y: box.y + dy };
      return !outside(moved) && moved.y >= MARGIN - EDGE_SLACK && moved.y + moved.height <= 1 - MARGIN + EDGE_SLACK && fixed.every((other) => overlapArea(moved, other) === 0);
    };
    const below = Math.max(...blocking.map((other) => other.y + other.height)) + GAP - box.y;
    const above = Math.min(...blocking.map((other) => other.y)) - GAP - (box.y + box.height);
    const dy = [below, above].sort((a, b) => Math.abs(a) - Math.abs(b)).find(clear);
    if (dy !== undefined) part.shift(dy);
  }

  const parts: [string, Rect][] = [
    ...(headline ? [["headline", headline.box] as [string, Rect]] : []),
    ...(subhead ? [["subline", subhead.box] as [string, Rect]] : []),
    ...(button ? [["button", button.shape] as [string, Rect]] : []),
    ...(badge ? [["badge", badge.shape] as [string, Rect]] : []),
    ...(logo ? [["logo", logo] as [string, Rect]] : []),
  ];
  for (const [name, box] of parts) if (outside(box)) problems.push(`the ${name} lies off the canvas`);
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      // Nothing may cover the logo; the other parts may touch a little.
      const limit = parts[i]![0] === "logo" || parts[j]![0] === "logo" ? 0 : MAX_OVERLAP;
      if (overlapShare(parts[i]![1], parts[j]![1]) > limit) problems.push(`the ${parts[i]![0]} and the ${parts[j]![0]} overlap`);
    }
  }
  return { headline, subhead, button, badge, logo, problems };
}

/** Why these words cannot be drawn on this size of the AI-made post, or null when they can. */
export function fitProblem(frame: AiFrame, ratio: Ratio, content: TemplateContent, hasLogo: boolean): string | null {
  const { problems } = placeParts(frame, ratio, content, hasLogo);
  return problems.length ? `${problems.join("; ")} (${ratio})` : null;
}

// ---------------------------------------------------------------- the layers

function textLayer(id: "headline" | "subhead" | "cta" | "badge", placed: PlacedText, spec: { color: string; align: TextLayer["style"]["align"]; bold: boolean; uppercase: boolean }, font: TextLayer["style"]["font"], middle: boolean): TextLayer {
  return {
    id,
    type: "text",
    slot: id,
    ...placed.box,
    text: placed.text,
    style: {
      font,
      weight: spec.bold ? 700 : 400,
      size: placed.size,
      minSize: placed.minSize,
      color: spec.color,
      align: spec.align,
      verticalAlign: middle ? "middle" : "top",
      lineHeight: placed.lineHeight,
      maxLines: placed.maxLines,
      ...(spec.uppercase ? { uppercase: true } : {}),
    },
  };
}

/** The words' panel's even padding on every side, as a share of the canvas's short side. */
const PANEL_PAD = 0.03;
/** The words' panel's corner radius, as a share of the canvas's short side. */
const PANEL_RADIUS = 0.04;
/** A badge or button this close to the panelled words (a share of the canvas's short side) sits with them, on the panel. */
const PANEL_JOINS = 0.06;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * One soft rounded panel in the page colour behind the words that need it
 * (the picture under them too busy for any ink): around all of them at once,
 * padded evenly, with the badge or button when they sit with those words,
 * never one box per text (never marked a scrim: the renderer's own scrims are
 * added on top only if still needed). Older frames, with a panel stored on
 * each text, draw this one panel too.
 */
function wordsPanel(texts: Rect[], shapes: Rect[], keepClear: Rect[], scrim: { fill: string; opacity: number }, ratio: Ratio): ShapeLayer {
  const { width: W, height: H } = RATIOS[ratio];
  const short = Math.min(W, H);
  const padX = (PANEL_PAD * short) / W;
  const padY = (PANEL_PAD * short) / H;
  const padded = (box: Rect): Rect => ({ x: box.x - padX, y: box.y - padY, width: box.width + 2 * padX, height: box.height + 2 * padY });
  const reach = (box: Rect): Rect => ({ x: box.x - (PANEL_JOINS * short) / W, y: box.y - (PANEL_JOINS * short) / H, width: box.width + (2 * PANEL_JOINS * short) / W, height: box.height + (2 * PANEL_JOINS * short) / H });
  let around = union(texts);
  for (const shape of shapes) {
    if (!overlaps(reach(around), shape)) continue;
    const grown = union([around, shape]);
    // Never over the product or words left bare: the badge or button then stays off the panel.
    if (keepClear.some((box) => overlaps(padded(grown), box))) continue;
    around = grown;
  }
  const box = padded(around);
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const width = Math.min(1, box.x + box.width) - x;
  const height = Math.min(1, box.y + box.height) - y;
  const radius = Math.min(0.5, (PANEL_RADIUS * short) / Math.max(1e-3, Math.min(width * W, height * H)));
  return {
    id: "words-panel",
    type: "shape",
    x: round(x),
    y: round(y),
    width: round(width),
    height: round(height),
    style: { fill: scrim.fill, radius: round(radius), opacity: scrim.opacity },
  };
}

const RADIUS: Record<AiShapeKind, number> = { pill: 0.5, rounded: 0.25, rect: 0.06, circle: 0.5, burst: 0 };

function shapeLayer(id: "cta-button" | "badge-shape", box: Rect, spec: AiShape): ShapeLayer {
  return {
    id,
    type: "shape",
    ...box,
    style: {
      fill: spec.fill,
      radius: RADIUS[spec.shape],
      opacity: 1,
      ...(spec.shape === "circle" ? { kind: "ellipse" as const } : spec.shape === "burst" ? { kind: "burst" as const, points: 18, depth: 0.82 } : {}),
    },
  };
}

/**
 * One size of the AI-made post as layers: the plate over the whole canvas,
 * the real product where the image showed it (when the plate was cleaned of
 * it), then the headline and subline, the badge, the button and the logo, each
 * where the image model put it, with the post's words. Words the post does
 * not have leave their part out.
 */
export function buildAiPost(frame: AiFrame, ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const parts = placeParts(frame, ratio, content, look.hasLogo);
  const plate: ImageLayer = { id: "background", type: "image", x: 0, y: 0, width: 1, height: 1, assetId: frame.plate, style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } };
  const layers: (Layer | null)[] = [plate];
  if (frame.shadow && frame.product && content.photo) {
    layers.push({ id: "photo-shadow", type: "shape", ...frame.shadow, style: { fill: "#000000", radius: 0.5, opacity: 0.22, kind: "ellipse" } });
  }
  // The real product where the image model put it, whole: its cutout when it has one, else the photo.
  if (frame.product && content.photo) {
    layers.push({
      id: "photo",
      type: "image",
      slot: "photo",
      ...frame.product,
      assetId: content.photoCutout ? cutoutKey(content.photo) : content.photo,
      style: { fit: "contain", focus: { x: 0.5, y: 0.5 } },
    });
  }
  // The words that need a panel share one, drawn under all of them.
  const words = [
    parts.headline ? { box: parts.headline.box, scrim: frame.headline.scrim } : null,
    parts.subhead && frame.subline ? { box: parts.subhead.box, scrim: frame.subline.scrim } : null,
  ].filter((item): item is { box: Rect; scrim: AiText["scrim"] } => item !== null);
  const panelled = words.filter((item) => item.scrim);
  const scrim = panelled[0]?.scrim;
  if (scrim) {
    const shapes = [parts.badge && frame.badge ? parts.badge.shape : null, parts.button && frame.button ? parts.button.shape : null].filter((box): box is Rect => box !== null);
    const bare = words.filter((item) => !item.scrim).map((item) => item.box);
    const product = frame.product && content.photo ? [frame.product] : [];
    layers.push(wordsPanel(panelled.map((item) => item.box), shapes, [...bare, ...product], scrim, ratio));
  }
  if (parts.headline) layers.push(textLayer("headline", parts.headline, frame.headline, look.fonts.heading, false));
  if (parts.subhead && frame.subline) layers.push(textLayer("subhead", parts.subhead, frame.subline, look.fonts.body, false));
  if (parts.badge && frame.badge) {
    layers.push(shapeLayer("badge-shape", parts.badge.shape, frame.badge));
    layers.push(textLayer("badge", parts.badge.label, { color: frame.badge.color, align: "center", bold: true, uppercase: frame.badge.uppercase }, look.fonts.body, true));
  }
  if (parts.button && frame.button) {
    layers.push(shapeLayer("cta-button", parts.button.shape, frame.button));
    layers.push(textLayer("cta", parts.button.label, { color: frame.button.color, align: "center", bold: true, uppercase: frame.button.uppercase }, look.fonts.body, true));
  }
  if (parts.logo) {
    const centre = parts.logo.x + parts.logo.width / 2;
    const logo: LogoLayer = { id: "logo", type: "logo", slot: "logo", ...parts.logo, style: { fit: "contain", align: centre < 0.4 ? "left" : centre > 0.6 ? "right" : "center" } };
    layers.push(logo);
  }
  return { background: look.colors.background, layers };
}
