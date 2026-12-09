import type { BrandColors } from "@/lib/brand/defaults";
import { contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import { backdropColor } from "@/lib/design/contrast";
import { cutoutKey } from "@/lib/design/cutout-key";
import { labelEms } from "@/lib/design/designs/label-width";
import { seededRandom } from "@/lib/design/layout/random";
import { anchorParts, bottom, inset, intersects, metrics, rect, regions, right, type Metrics, type Rect, type Regions } from "@/lib/design/layout/regions";
import { balancedTop, readableLogo, straddles } from "@/lib/design/layout/rules";
import type { Composition, HeadlineStyle, Motif } from "@/lib/design/layout/schema";
import type { Clip, Gradient, ImageLayer, Layer, LogoLayer, Ratio, Scene, ShapeLayer, TextLayer, TextStyle } from "@/lib/design/scene";
import { isEmpty, type Built, type FrameKind, type TemplateContent, type TemplateLook } from "@/lib/design/template-kit";

/**
 * The layout engine: turns a composition (lib/design/layout/schema.ts) into
 * a scene for one frame at one size. The art director decides where the
 * photo goes and in what frame, how the page is painted, where and how the
 * words sit, the decoration, the badge and the button; this code decides the
 * geometry, so that whatever it chose:
 *
 * - every word is whole and readable: text keeps a 5% margin (stories keep
 *   to the 10% to 90% band their controls leave free), text boxes never
 *   overlap, each box holds its lines at its starting size, the button grows
 *   with its label, and each text's colour reads at 4.5:1 on what is behind
 *   it, whatever the photo shows (a panel or shade is put behind words over a
 *   photo);
 * - each text box lies wholly on one backdrop (a panel, the photo, one field
 *   of the page), never across an edge, so the contrast check reads the
 *   colour actually behind it;
 * - the logo is drawn last, in a corner with its clear space, never on a
 *   photo unless the photo is the whole page;
 * - decoration keeps off the words, the logo, the badge and the photo's subject.
 *
 * Layout happens in base pixels (half the export size), so circles are round
 * and margins equal; the result is converted to the scene's fractions at the
 * end. Pure and seeded: the server and the browser build the same scene.
 *
 * Layer ids: "page-*" paint the page, "motif-*" are decoration, "photo" is
 * the picture (or a block of brand colour standing in for it) with
 * "photo-frame" and "photo-shadow" for a polaroid, "panel" (and
 * "panel-shadow") sits behind the words, "headline-mark", "headline-rule" and
 * "headline-box" dress the headline, "cta-button" (with "cta-shadow",
 * "cta-dot" and the "cta-arrow" mark) is the button, "badge-shape" (with
 * "badge-ring" or "badge-hole") carries the badge, and "logo" is the logo.
 */

const WHITE = "#ffffff";
const BLACK = "#000000";

type Colors = BrandColors;

interface Ctx {
  layout: Composition;
  kind: FrameKind;
  m: Metrics;
  look: TemplateLook;
  colors: Colors;
  content: TemplateContent;
}

const light = (color: string) => relativeLuminance(color) > 0.35;
const reads = (ink: string, on: string) => contrastRatio(ink, on) >= MIN_TEXT_CONTRAST;
const round5 = (value: number) => Math.round(value * 1e5) / 1e5;

/** How loud the words are, as factors on size, spacing and the width of the column. */
const SCALES = {
  airy: { size: 0.84, gap: 1.3, width: 0.82 },
  balanced: { size: 1, gap: 1, width: 0.92 },
  bold: { size: 1.18, gap: 0.85, width: 1 },
} as const;

/** The headline's size against the balanced size, by its style. */
const HEADLINE_SIZE: Record<HeadlineStyle, number> = {
  bold: 1,
  huge: 1.34,
  caps: 0.8,
  outlined: 1.16,
  marker: 0.92,
  underline: 1,
  boxed: 0.86,
  quiet: 0.74,
};

/** The smallest a text may shrink to, as a share of the canvas width (as the templates keep). */
function floors(m: Metrics) {
  const wide = m.orient === "wide";
  return { headline: (wide ? 0.034 : 0.04) * m.W, text: (wide ? 0.02 : 0.024) * m.W };
}

// Estimating text before a canvas measures it. The fitter still shrinks what
// comes out longer, so the guesses lean wide (see label-width.ts).

const SPACE_EMS = 0.32;

/** How many lines `value` takes at `size` px in a column `width` px wide, wrapping at spaces (or anywhere in Japanese and Chinese). */
export function estimateLines(value: string, size: number, width: number, spacing = 0): number {
  const perEm = size * (1 + spacing);
  if (!(width > 0) || !(perEm > 0)) return 1;
  let lines = 0;
  for (const paragraph of value.split(/\n/u)) {
    const words = paragraph.trim().split(/\s+/u).filter(Boolean);
    let line = 0;
    lines += 1;
    for (const word of words) {
      const wordWidth = labelEms(word) * perEm;
      const needed = line === 0 ? wordWidth : line + SPACE_EMS * perEm + wordWidth;
      if (needed <= width) {
        line = needed;
        continue;
      }
      if (line > 0) lines += 1;
      // A word longer than the line (or a run of Han characters) breaks across lines.
      lines += Math.max(0, Math.ceil(wordWidth / width) - 1);
      line = wordWidth % width || Math.min(wordWidth, width);
    }
  }
  return Math.max(1, lines);
}

/** The width of a one-line label at `size` px, letter spacing included. */
function labelPx(value: string, size: number, spacing = 0): number {
  return (labelEms(value) + Array.from(value.trim()).length * spacing) * size;
}

// Layers, in base pixels until `toScene` converts them.

function shapeLayer(id: string, r: Rect, fill: string, style: Partial<ShapeLayer["style"]> = {}): ShapeLayer {
  return { id, type: "shape", x: r.x, y: r.y, width: r.w, height: r.h, style: { fill, radius: 0, opacity: 1, ...style } };
}

interface TextSpec {
  font: TextStyle["font"];
  weight: 400 | 700;
  size: number;
  minSize: number;
  align: TextStyle["align"];
  verticalAlign?: TextStyle["verticalAlign"];
  lineHeight: number;
  maxLines?: number;
  uppercase?: boolean;
  letterSpacing?: number;
  outline?: number;
  rotation?: number;
}

function textLayer(id: string, slot: TextLayer["slot"] | null, r: Rect, value: string, spec: TextSpec): TextLayer {
  return {
    id,
    type: "text",
    ...(slot ? { slot } : {}),
    x: r.x,
    y: r.y,
    width: r.w,
    height: r.h,
    text: value,
    style: {
      font: spec.font,
      weight: spec.weight,
      size: spec.size,
      minSize: Math.min(spec.minSize, spec.size),
      // Coloured once every backdrop is known (see `inked`).
      color: BLACK,
      align: spec.align,
      verticalAlign: spec.verticalAlign ?? "top",
      lineHeight: spec.lineHeight,
      ...(spec.maxLines ? { maxLines: spec.maxLines } : {}),
      ...(spec.uppercase ? { uppercase: true } : {}),
      ...(spec.letterSpacing ? { letterSpacing: spec.letterSpacing } : {}),
      ...(spec.outline ? { outline: spec.outline } : {}),
      ...(spec.rotation ? { rotation: spec.rotation } : {}),
    },
  };
}

const area = (layer: Layer): Rect => ({ x: layer.x, y: layer.y, w: layer.width, h: layer.height });

/** The box `inner` takes once turned with `pivot` by `degrees` about the pivot's centre (each node turns about its own centre). */
function swung(inner: Rect, pivot: Rect, degrees: number): Rect {
  const radians = (degrees * Math.PI) / 180;
  const px = pivot.x + pivot.w / 2;
  const py = pivot.y + pivot.h / 2;
  const dx = inner.x + inner.w / 2 - px;
  const dy = inner.y + inner.h / 2 - py;
  const cx = px + dx * Math.cos(radians) - dy * Math.sin(radians);
  const cy = py + dx * Math.sin(radians) + dy * Math.cos(radians);
  return rect(cx - inner.w / 2, cy - inner.h / 2, inner.w, inner.h);
}

/** `r` shrunk about its centre so that, turned `degrees`, it still fits inside `r`. */
function fitTurned(r: Rect, degrees: number): Rect {
  if (!degrees) return r;
  const radians = Math.abs((degrees * Math.PI) / 180);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const k = Math.min(r.w / (r.w * cos + r.h * sin), r.h / (r.w * sin + r.h * cos));
  const w = r.w * k;
  const h = r.h * k;
  return rect(r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
}

/** The middle 60% of a photo, where its subject is taken to be (as art.ts keeps it). */
const subject = (r: Rect): Rect => rect(r.x + r.w * 0.2, r.y + r.h * 0.2, r.w * 0.6, r.h * 0.6);

const grow = (r: Rect, by: number): Rect => rect(r.x - by, r.y - by, r.w + 2 * by, r.h + 2 * by);

// Colours.

interface Palette {
  /** The page. */
  page: string;
  /** Brand colour for fields, bands and tabs, deep enough to carry words. */
  field: string;
  accent: string;
  /** A deep shade for scrims over photos. */
  deep: string;
  /** The card's surface. */
  surface: string;
  /** Decoration's colour on the page. */
  motif: string;
}

/** `color` stepped towards black or white until white or the kit's text reads on it. */
function carrying(color: string, colors: Colors): string {
  for (let step = 0; step <= 10; step += 1) {
    const toward = light(color) ? WHITE : BLACK;
    const tone = mix(color, toward, step / 20);
    if (reads(WHITE, tone) || reads(colors.text, tone)) return tone;
  }
  return color;
}

function palette(colors: Colors): Palette {
  const page = colors.background;
  const field = contrastRatio(colors.primary, page) >= 1.6 ? carrying(colors.primary, colors) : carrying(colors.text, colors);
  const surface = light(page) ? (relativeLuminance(page) > 0.95 ? mix(colors.primary, WHITE, 0.93) : WHITE) : mix(page, WHITE, 0.1);
  const motif = contrastRatio(colors.accent, page) >= 1.5 ? colors.accent : field;
  return { page, field, accent: colors.accent, deep: mix(colors.primary, BLACK, 0.62), surface, motif };
}

// The words.

interface Block {
  layers: Layer[];
  /** Every text box and the button, for keeping other things off them. */
  boxes: Rect[];
  /** The block as a whole. */
  bounds: Rect;
  /** How far a panel reaches past the words. */
  pad: number;
}

interface Sizes {
  headline: number;
  subhead: number;
  body: number;
  cta: number;
  headLines: number;
  subLines: number;
  bodyLines: number;
}

function headlineSpec(ctx: Ctx, style: HeadlineStyle, size: number, minSize: number, align: TextStyle["align"], maxLines: number): TextSpec {
  const base: TextSpec = { font: ctx.look.fonts.heading, weight: 700, size, minSize, align, lineHeight: 1.08, maxLines };
  switch (style) {
    case "huge":
      return { ...base, lineHeight: 0.98 };
    case "caps":
      return { ...base, uppercase: true, letterSpacing: 0.05, lineHeight: 1.06 };
    case "outlined":
      return { ...base, outline: 0.06, lineHeight: 1.02 };
    case "quiet":
      return { ...base, weight: 400, lineHeight: 1.18 };
    case "bold":
    case "marker":
    case "underline":
    case "boxed":
      return base;
  }
}

/** The longest headline outlined letters can carry: a few words. */
export const OUTLINED_MAX_CHARS = 20;

/**
 * Outlined letters only read when they are few and large; a longer headline
 * is set solid and bold (lettering that is only an outline turns to lace at
 * a small size). The size is checked once the words are laid out.
 */
function headlineStyle(layout: Composition, headline: string): HeadlineStyle {
  const style = layout.text.headline;
  if (style === "outlined" && Array.from(headline.trim()).length > OUTLINED_MAX_CHARS) return "bold";
  return style;
}

/** How much of its room a poster's block of words fills, by the composition's scale: the rest is deliberate space. */
const POSTER_FILL = { airy: 0.62, balanced: 0.76, bold: 0.9 } as const;

/**
 * A carousel's reading slide: its words are the page, so short copy grows
 * until the block takes at least this share of its room (never past the
 * poster's fill), with a line or two more for a long headline and a body
 * that may grow towards the headline, kept well under it.
 */
const READING = { fill: 0.62, extraLines: { square: 1, portrait: 1, tall: 2, wide: 0 }, bodyCap: 0.062, bodyToHead: 0.56 } as const;

/** The headline's largest and smallest comfortable sizes, as shares of the short side, before the style's factor. */
function headlineRange(poster: boolean, overPhoto: boolean) {
  // A poster's words are its picture; beside a photo they share the page.
  if (poster) return { cap: 0.2, confident: 0.08, least: 0.062 };
  if (overPhoto) return { cap: 0.13, confident: 0.072, least: 0.056 };
  return { cap: 0.118, confident: 0.068, least: 0.054 };
}

/**
 * Lays the words out in `room`: headline, subhead, body and button stacked
 * in a column, placed at the composition's anchor. `level` says how much
 * they may give (0: a little; 1: more; 2: down to their floors, cutting
 * supporting copy short); `eyebrow` keeps room above the headline for the
 * offer. Why they do not fit, when they do not, so the caller can give them
 * more room.
 */
function layoutWords(ctx: Ctx, room: Rect, pal: Palette, level: number, eyebrow = 0, solid = false, overPhoto = false): { block: Block; sizes: Sizes } | string {
  const { layout, m, content, look } = ctx;
  const scale = SCALES[layout.text.scale];
  const floor = floors(m);
  const { v, h } = anchorParts(layout.text.anchor);
  const align = layout.text.align;
  const chosen = headlineStyle(layout, content.headline);
  const style: HeadlineStyle = solid && chosen === "outlined" ? "bold" : chosen;
  const poster = layout.photo.placement === "none";
  const reading = poster && ctx.kind === "content";
  const panel = layout.text.panel;
  const padded = panel === "card" || panel === "glass" || panel === "outline" || panel === "tab";
  const pad = padded ? 0.05 * m.S : panel === "band" ? 0.045 * m.S : 0;
  const inner = panel === "band" ? inset(room, 0, pad) : inset(room, pad, pad);
  if (inner.w < 0.3 * m.W * (m.orient === "wide" ? 0.8 : 1) || inner.h <= 0) return "too narrow";

  // A comfortable measure: never wider than the room, nor much wider than the short side.
  const width = Math.min(inner.w, Math.max(inner.w * scale.width, Math.min(inner.w, 0.36 * m.W)), (m.orient === "wide" ? 1.2 : 1.7) * m.S);
  const narrow = width < 0.5 * m.W && m.orient !== "wide";
  const headLimit = poster && m.orient !== "wide" ? 4 : style === "huge" ? 3 : narrow || m.orient === "tall" ? 4 : 3;
  const has = {
    headline: !isEmpty(content.headline),
    subhead: !isEmpty(content.subhead),
    body: !isEmpty(content.body),
    cta: !isEmpty(content.cta),
  };
  const caps = style === "caps";
  const headDrawn = caps ? content.headline.toUpperCase() : content.headline;
  const spacing = caps ? 0.05 : 0;
  // Boxed and marked headlines sit a little in from the column, inside their shape.
  const headInset = style === "boxed" ? 0.045 * m.S : style === "marker" ? 0.02 * m.S : 0;
  const headWidth = width - 2 * headInset;

  // The headline starts as large as the room allows (a poster's fills it),
  // then steps down until it fits its lines and its room. At the first level
  // it keeps a confident size (the photo gives way instead); at the last
  // anything down to the floor goes.
  const factor = scale.size * HEADLINE_SIZE[style];
  const range = headlineRange(poster, overPhoto);
  // Never so large that the longest word breaks across lines.
  const longest = Math.max(1, ...headDrawn.split(/\s+/u).filter(Boolean).map((word) => labelEms(word) + Array.from(word).length * spacing));
  let head = m.S * range.cap * factor;
  head = Math.min(head, headWidth / (poster ? 4.2 : 5.2), (headWidth * 0.9) / longest);
  head = Math.max(head, floor.headline);
  // "bold" asks the words to fill their space, not to refuse a smaller one: its least sizes are balanced's.
  const least = Math.min(1, scale.size) * HEADLINE_SIZE[style] * m.S;
  const headMin = Math.max(floor.headline, Math.min(head, [range.confident * least, range.least * least, 0][level]!));
  let headLines = has.headline ? estimateLines(headDrawn, head, headWidth * 0.94, spacing) : 0;
  while (has.headline && headLines > headLimit && head > headMin) {
    head = Math.max(headMin, head * 0.94);
    headLines = estimateLines(headDrawn, head, headWidth * 0.94, spacing);
  }
  if (headLines > headLimit && level < 2) return "headline too long for the column";
  headLines = Math.min(headLines, headLimit + 1);
  const textCap = m.S * (m.orient === "wide" ? 0.05 : poster ? 0.05 : 0.042);
  let sub = Math.max(floor.text, Math.min(textCap, head * 0.42));
  let body = Math.max(floor.text, Math.min(textCap * 1.1, head * 0.46));
  let cta = Math.max(floor.text, Math.min(m.S * 0.04, head * 0.4));
  const subLimit = m.orient === "wide" ? 2 : 3;
  let subLines = has.subhead ? Math.min(subLimit, estimateLines(content.subhead, sub, width * 0.94)) : 0;
  let bodyLines = has.body ? Math.min(7, estimateLines(content.body, body, width * 0.94)) : 0;
  // Supporting copy cut short is a last resort: before that the photo shrinks.
  if (level < 2 && has.subhead && estimateLines(content.subhead, sub, width * 0.94) > subLimit) return "subhead too long for the column";

  // The button: as wide as its label at its starting size, within the column.
  const ctaStyle = layout.cta;
  const ctaCaps = ctaStyle === "block";
  const ctaSpacing = ctaCaps ? 0.06 : 0;
  const ctaDrawn = ctaCaps ? content.cta.toUpperCase() : content.cta;
  const buttonFor = (size: number) => {
    const height = ctaStyle === "underline" ? size * 1.5 : size * (ctaStyle === "block" || ctaStyle === "tab" ? 2.6 : 2.4);
    const padX = height * (ctaStyle === "underline" ? 0.36 : ctaStyle === "block" || ctaStyle === "tab" ? 0.55 : 0.5);
    const dot = ctaStyle === "arrow" ? height * 0.72 : 0;
    const dotGap = ctaStyle === "arrow" ? height * 0.22 : 0;
    // A hair of slack, so a guess that comes up short still fits at the starting size.
    const label = labelPx(ctaDrawn, size, ctaSpacing) * 1.04 + 2;
    return { height, padX, dot, dotGap, label, width: label + 2 * padX + dot + dotGap };
  };
  if (has.cta) {
    while (buttonFor(cta).width > width && cta > floor.text) cta = Math.max(floor.text, cta * 0.94);
    // A label that would have to shrink below its floor needs a wider column: the photo gives way first.
    if (buttonFor(cta).width > width && level < 2) return "button too wide for the column";
  }

  const gaps = {
    afterHead: Math.min(head * 0.42, 0.05 * m.S) * scale.gap,
    afterSub: sub * 1.1 * scale.gap,
    beforeCta: Math.max(cta * 1.3, 0.035 * m.S) * scale.gap,
  };
  const ruleHeight = () => Math.max(3, head * 0.07);
  // An underline's rule and gaps follow the headline's size, so they are measured afresh as it shrinks or grows.
  const extraHead = () => (style === "underline" ? head * 0.28 + ruleHeight() + head * 0.1 : 0);
  const headBox = (lines: number) => lines * head * headlineSpec(ctx, style, head, head, align, headLimit).lineHeight + 2 * headInset;
  const total = () =>
    eyebrow +
    (has.headline ? headBox(headLines) + extraHead() : 0) +
    (has.subhead ? (has.headline ? gaps.afterHead : 0) + subLines * sub * 1.32 : 0) +
    (has.body ? (has.headline || has.subhead ? gaps.afterHead : 0) + bodyLines * body * 1.4 : 0) +
    (has.cta ? (has.headline || has.subhead || has.body ? gaps.beforeCta : 0) + buttonFor(cta).height : 0);

  const smaller = () => {
    head = Math.max(headMin, head * 0.94);
    headLines = Math.min(headLimit + 1, estimateLines(headDrawn, head, headWidth * 0.94, spacing));
    sub = Math.max(floor.text, Math.min(sub, head * 0.42));
    body = Math.max(floor.text, Math.min(body, head * 0.46));
    cta = Math.max(floor.text, Math.min(cta, head * 0.4));
    subLines = has.subhead ? Math.min(subLimit, estimateLines(content.subhead, sub, width * 0.94)) : 0;
    bodyLines = has.body ? Math.min(7, estimateLines(content.body, body, width * 0.94)) : 0;
  };
  // A poster's words fill their share of the room and leave the rest as space.
  let guard = 0;
  const target = poster ? inner.h * POSTER_FILL[layout.text.scale] : inner.h;
  while (total() > target && head > headMin * 1.02 && guard < 60) {
    guard += 1;
    smaller();
  }
  // Too tall: smaller sizes first, then fewer lines of the supporting copy.
  guard = 0;
  while (total() > inner.h && guard < 40) {
    guard += 1;
    if (head > headMin * 1.02) {
      smaller();
      continue;
    }
    if (level < 2) break;
    if (subLines > 1) {
      subLines -= 1;
      continue;
    }
    if (bodyLines > 2) {
      bodyLines -= 1;
      continue;
    }
    break;
  }
  if (total() > inner.h + 0.5) return "too tall";
  // A reading slide with little to say grows into its page: the headline while it keeps to its lines, then the body.
  if (reading) {
    const goal = inner.h * READING.fill;
    const headCap = Math.min(m.S * range.cap * factor, headWidth / 4.2, (headWidth * 0.9) / longest);
    const bodyCap = m.S * READING.bodyCap;
    for (let step = 0; step < 60 && total() < goal; step += 1) {
      let grew = false;
      const nextHead = Math.min(headCap, head * 1.04);
      if (has.headline && nextHead > head + 0.01) {
        const was = { head, headLines };
        head = nextHead;
        headLines = estimateLines(headDrawn, head, headWidth * 0.94, spacing);
        if (headLines > headLimit + READING.extraLines[m.orient] || total() > target) {
          head = was.head;
          headLines = was.headLines;
        } else grew = true;
      }
      const nextBody = Math.min(bodyCap, head * READING.bodyToHead, body * 1.04);
      if (has.body && nextBody > body + 0.01) {
        const was = { body, bodyLines };
        const lines = estimateLines(content.body, nextBody, width * 0.94);
        body = nextBody;
        bodyLines = Math.min(7, lines);
        if (lines > 7 || total() > target) {
          body = was.body;
          bodyLines = was.bodyLines;
        } else grew = true;
      }
      if (!grew) break;
    }
  }
  // Outlined letters that came out small or long are set solid instead.
  if (style === "outlined" && (head < 0.1 * m.S || headLines > 2)) return layoutWords(ctx, room, pal, level, eyebrow, true, overPhoto);

  const height = total();
  const x = h === "left" ? inner.x : h === "right" ? right(inner) - width : inner.x + (inner.w - width) / 2;
  // Words in a space of their own never leave a large empty band in it: they move toward the middle just
  // far enough (lib/design/layout/rules.ts). Over a photo the anchor holds, keeping them off its subject;
  // in a tab that runs from the words to the canvas's top or bottom edge too (panelParts: centred, top or
  // bottom), which would hold the empty band. A sideways tab is as tall as the words, so they balance as usual.
  const y = overPhoto || (panel === "tab" && h === "center" && v !== "middle")
    ? v === "top" ? inner.y : v === "bottom" ? bottom(inner) - height : inner.y + (inner.h - height) / 2
    : balancedTop(v, { y: inner.y, h: inner.h }, height);
  const bounds = rect(x, y, width, height);
  const layers: Layer[] = [];
  const boxes: Rect[] = [];
  let cursor = y + eyebrow;

  if (has.headline) {
    const boxH = headBox(headLines);
    const outer = rect(x, cursor, width, boxH);
    const textBox = inset(outer, headInset, headInset);
    const spec = headlineSpec(ctx, style, head, Math.max(floor.headline, head * 0.66), align, (reading ? Math.max(headLimit, headLines) : headLimit) + 1);
    if (style === "marker") {
      // A highlighter stroke behind the words, hugging the widest line.
      const widest = Math.min(headWidth, headLines > 1 ? headWidth : labelPx(headDrawn, head, spacing) * 1.04);
      const markX = align === "left" ? outer.x : align === "right" ? right(outer) - widest - 2 * headInset : outer.x + (outer.w - widest - 2 * headInset) / 2;
      layers.push(shapeLayer("headline-mark", rect(markX, outer.y, widest + 2 * headInset, outer.h), pal.accent, { radius: 0.08, rotation: -1.2 }));
    }
    if (style === "boxed") layers.push(shapeLayer("headline-box", outer, pal.page, { stroke: { color: BLACK, width: round5(Math.max(2, head * 0.06) / m.W) } }));
    layers.push(textLayer("headline", "headline", textBox, content.headline, { ...spec, verticalAlign: v === "bottom" ? "bottom" : "top" }));
    boxes.push(textBox);
    cursor += boxH;
    if (style === "underline") {
      cursor += head * 0.28;
      const ruleW = Math.min(width, Math.max(head * 1.6, 0.16 * m.S));
      const ruleX = align === "left" ? x : align === "right" ? x + width - ruleW : x + (width - ruleW) / 2;
      layers.push(shapeLayer("headline-rule", rect(ruleX, cursor, ruleW, ruleHeight()), pal.accent, { radius: 0.5 }));
      cursor += ruleHeight() + head * 0.1;
    }
  }
  if (has.subhead) {
    if (has.headline) cursor += gaps.afterHead;
    const box = rect(x, cursor, width, subLines * sub * 1.32);
    layers.push(
      textLayer("subhead", "subhead", box, content.subhead, {
        font: look.fonts.body,
        weight: 400,
        size: sub,
        minSize: floor.text,
        align,
        lineHeight: 1.3,
        maxLines: subLines,
      }),
    );
    boxes.push(box);
    cursor += box.h;
  }
  if (has.body) {
    if (has.headline || has.subhead) cursor += gaps.afterHead;
    const box = rect(x, cursor, width, bodyLines * body * 1.4);
    layers.push(
      textLayer("body", "body", box, content.body, {
        font: look.fonts.body,
        weight: 400,
        size: body,
        minSize: floor.text,
        align,
        lineHeight: 1.38,
        maxLines: bodyLines,
      }),
    );
    boxes.push(box);
    cursor += box.h;
  }
  if (has.cta) {
    if (has.headline || has.subhead || has.body) cursor += gaps.beforeCta;
    const button = buttonFor(cta);
    const bw = Math.min(width, button.width);
    const bx = align === "left" ? x : align === "right" ? x + width - bw : x + (width - bw) / 2;
    const parts = ctaLayers(ctx, rect(bx, cursor, bw, button.height), button, cta, ctaDrawn !== content.cta, pal);
    layers.push(...parts.layers);
    boxes.push(...parts.boxes);
    cursor += button.height;
  }

  return {
    block: { layers, boxes, bounds, pad },
    sizes: { headline: head, subhead: sub, body, cta, headLines, subLines, bodyLines },
  };
}

/**
 * The panel behind the words. A band runs to the canvas edges and a tab
 * joins the nearest edge, each stopping at a photo beside the words rather
 * than crossing it.
 */
function panelParts(ctx: Ctx, bounds: Rect, pad: number, photo: Rect | null, pal: Palette): { layers: Layer[]; box: Rect | null } {
  const { m, layout } = ctx;
  const { v, h } = anchorParts(layout.text.anchor);
  const padded = grow(bounds, pad);
  // The nearest the panel may reach on each side: the canvas edge, or a photo in its rows.
  let left = 0;
  let rightEdge = m.W;
  if (photo) {
    const rows = photo.y < bottom(padded) && bottom(photo) > padded.y;
    if (rows && right(photo) <= bounds.x) left = Math.max(left, right(photo));
    if (rows && photo.x >= right(bounds)) rightEdge = Math.min(rightEdge, photo.x);
  }
  switch (layout.text.panel) {
    case "none":
      return { layers: [], box: null };
    case "card": {
      const shadow = rect(padded.x, padded.y + 0.014 * m.S, padded.w, padded.h);
      return {
        layers: [shapeLayer("panel-shadow", shadow, BLACK, { radius: 0.06, opacity: 0.1 }), shapeLayer("panel", padded, pal.surface, { radius: 0.06 })],
        box: rect(padded.x, padded.y, padded.w, bottom(shadow) - padded.y),
      };
    }
    case "glass":
      return { layers: [shapeLayer("panel", padded, light(pal.page) ? WHITE : pal.page, { radius: 0.07, opacity: 0.86, stroke: { color: WHITE, width: round5(1.5 / m.W) } })], box: padded };
    case "outline":
      return { layers: [shapeLayer("panel", padded, pal.page, { stroke: { color: pal.field, width: round5(Math.max(2, 0.004 * m.W) / m.W) } })], box: padded };
    case "band": {
      const band = rect(left, padded.y, rightEdge - left, padded.h);
      return { layers: [shapeLayer("panel", band, pal.field)], box: band };
    }
    case "tab": {
      const toLeft = h === "left" || (h === "center" && v === "middle");
      let box = padded;
      if (toLeft) box = rect(left, padded.y, right(padded) - left, padded.h);
      else if (h === "right") box = rect(padded.x, padded.y, rightEdge - padded.x, padded.h);
      else if (v === "bottom") box = rect(padded.x, padded.y, padded.w, m.H - padded.y);
      else box = rect(padded.x, 0, padded.w, bottom(padded));
      if (photo && intersects(box, photo)) box = padded;
      return { layers: [shapeLayer("panel", box, pal.field)], box };
    }
  }
}

interface ButtonSize {
  height: number;
  padX: number;
  dot: number;
  dotGap: number;
  label: number;
  width: number;
}

/** The button in its style: the shape, its label, and any mark at its end. */
function ctaLayers(ctx: Ctx, box: Rect, button: ButtonSize, size: number, caps: boolean, pal: Palette): { layers: Layer[]; boxes: Rect[] } {
  const { look, content, m } = ctx;
  const style = ctx.layout.cta;
  const labelBox = rect(box.x + button.padX, box.y, box.w - 2 * button.padX - button.dot - button.dotGap, box.h);
  const label = (extra: Partial<TextSpec> = {}) =>
    textLayer("cta", "cta", labelBox, content.cta, {
      font: look.fonts.body,
      weight: 700,
      size,
      minSize: size,
      align: "center",
      verticalAlign: "middle",
      lineHeight: 1.1,
      maxLines: 1,
      ...(caps ? { uppercase: true, letterSpacing: 0.06 } : {}),
      ...extra,
    });
  switch (style) {
    case "pill":
      return { layers: [shapeLayer("cta-button", box, pal.accent, { radius: 0.5 }), label()], boxes: [box] };
    case "outline":
      return {
        layers: [shapeLayer("cta-button", box, pal.page, { radius: 0.5, stroke: { color: pal.field, width: round5(Math.max(1.5, size * 0.09) / m.W) } }), label()],
        boxes: [box],
      };
    case "underline": {
      // A slim button framed in the accent: a call to action always has a visible frame (it once had only a rule under it).
      return {
        layers: [shapeLayer("cta-button", box, pal.page, { radius: 0.14, stroke: { color: pal.accent, width: round5(Math.max(2, size * 0.1) / m.W) } }), label()],
        boxes: [box],
      };
    }
    case "block":
      return { layers: [shapeLayer("cta-button", box, pal.field, { radius: 0.14 }), label()], boxes: [box] };
    case "tab": {
      const offset = Math.max(3, 0.009 * m.S);
      const shadow = rect(box.x + offset, box.y + offset, box.w, box.h);
      const outer = rect(box.x, box.y, box.w + offset, box.h + offset);
      return {
        layers: [shapeLayer("cta-shadow", shadow, pal.field), shapeLayer("cta-button", box, pal.accent, { stroke: { color: pal.field, width: round5(Math.max(1.5, size * 0.07) / m.W) } }), label()],
        boxes: [outer],
      };
    }
    case "arrow": {
      const dot = rect(right(box) - button.padX * 0.36 - button.dot, box.y + (box.h - button.dot) / 2, button.dot, button.dot);
      const mark = textLayer("cta-arrow", null, dot, "→", {
        font: look.fonts.body,
        weight: 700,
        size: size * 1.05,
        minSize: size,
        align: "center",
        verticalAlign: "middle",
        lineHeight: 1,
        maxLines: 1,
      });
      return {
        layers: [shapeLayer("cta-button", box, pal.accent, { radius: 0.5 }), shapeLayer("cta-dot", dot, pal.field, { kind: "ellipse" }), label(), mark],
        boxes: [box],
      };
    }
  }
}

// The photo.

interface PhotoPart {
  layers: Layer[];
  /** The photo as drawn (its subject is kept clear of decoration). */
  box: Rect;
}

/** A block of brand colour in place of a missing photo, so the layout never shows a hole. */
function standIn(colors: Colors): Gradient {
  return {
    type: "linear",
    angle: 120,
    stops: [
      { at: 0, color: mix(colors.primary, WHITE, 0.2) },
      { at: 1, color: mix(colors.primary, colors.accent, 0.35) },
    ],
  };
}

function photoLayer(ctx: Ctx, r: Rect, style: Partial<ImageLayer["style"]>): ImageLayer | ShapeLayer {
  const { content, colors } = ctx;
  if (isEmpty(content.photo)) {
    const gradient = standIn(colors);
    const fill = gradient.stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), gradient.stops[0]!.color);
    return {
      ...shapeLayer("photo", r, fill, {
        gradient,
        radius: style.radius ?? 0,
        ...(style.rotation ? { rotation: style.rotation } : {}),
        ...(style.clip ? { clip: style.clip } : {}),
      }),
      slot: "photo",
    };
  }
  return {
    id: "photo",
    type: "image",
    slot: "photo",
    x: r.x,
    y: r.y,
    width: r.w,
    height: r.h,
    assetId: content.photo,
    style: { fit: "cover", focus: { x: 0.5, y: 0.5 }, ...style },
  };
}

/** The photo's cutout (the product without its plain background) contained in a box: only a photo that has one. */
function cutoutLayer(ctx: Ctx, r: Rect): ImageLayer {
  return { id: "photo", type: "image", slot: "photo", x: r.x, y: r.y, width: r.w, height: r.h, assetId: cutoutKey(ctx.content.photo!), style: { fit: "contain", focus: { x: 0.5, y: 0.5 } } };
}

/**
 * A product photo in a side column, whole: never cropped. On its own backdrop
 * colour the photo is contained in the column, which is filled with that
 * colour, so the frame reads as one studio shot; without a known backdrop, a
 * photo with a cutout stands contained on a pale field of the brand's colour;
 * any other photo fills its column as before.
 */
function productParts(ctx: Ctx, box: Rect): PhotoPart | null {
  const { content, colors } = ctx;
  if (ctx.layout.photo.fit !== "contain" || isEmpty(content.photo)) return null;
  // A product with a cutout always stands free and large on the page itself: no studio box around it,
  // so it reads as an ad, and in the editor it moves as the product alone.
  if (content.photoCutout) return { layers: [cutoutLayer(ctx, inset(box, Math.min(box.w, box.h) * 0.03))], box };
  if (content.photoBackdrop) {
    return { layers: [{ ...shapeLayer("photo-backdrop", box, content.photoBackdrop), slot: "photo" }, photoLayer(ctx, box, { fit: "contain" })], box };
  }
  // No cutout and no known backdrop: the product is still shown whole, contained on a pale field of the brand's colour.
  return { layers: [{ ...shapeLayer("photo-backdrop", box, mix(colors.primary, WHITE, 0.9)), slot: "photo" }, photoLayer(ctx, box, { fit: "contain" })], box };
}

/** The photo fitted into its region in its frame: cut to its outline, tilted, and for a polaroid set in a white card. */
function photoParts(ctx: Ctx, region: Regions): PhotoPart | null {
  const box = region.photo;
  if (!box) return null;
  const { shape, tilt } = ctx.layout.photo;
  const { content } = ctx;
  const bleeding = region.bleed.left || region.bleed.right || region.bleed.top || region.bleed.bottom;
  // Frames that sit inside the margins may tilt; one that runs off the canvas stays square to it.
  const turn = bleeding ? 0 : Math.round(tilt * 10) / 10;
  const facing = region.side === "left" ? "right" : region.side === "right" ? "left" : region.side === "top" ? "bottom" : "top";
  const square = (r: Rect) => {
    const d = Math.min(r.w, r.h);
    return rect(r.x + (r.w - d) / 2, r.y + (r.h - d) / 2, d, d);
  };
  switch (shape) {
    case "rect":
      return productParts(ctx, box) ?? { layers: [photoLayer(ctx, fitTurned(box, turn), { ...(turn ? { rotation: turn } : {}) })], box };
    case "rounded": {
      const r = fitTurned(box, turn);
      return { layers: [photoLayer(ctx, r, { radius: 0.08, ...(turn ? { rotation: turn } : {}) })], box: r };
    }
    case "pill": {
      const r = fitTurned(box, turn);
      return { layers: [photoLayer(ctx, r, { radius: 0.5, ...(turn ? { rotation: turn } : {}) })], box: r };
    }
    case "circle": {
      const r = fitTurned(square(box), turn);
      return { layers: [photoLayer(ctx, r, { clip: { kind: "ellipse" }, ...(turn ? { rotation: turn } : {}) })], box: r };
    }
    case "blob": {
      const r = fitTurned(square(box), turn);
      return { layers: [photoLayer(ctx, r, { clip: { kind: "blob", seed: (ctx.layout.seed % 997) + 3 }, ...(turn ? { rotation: turn } : {}) })], box: r };
    }
    case "arch": {
      const r = fitTurned(box.w > box.h * 0.95 ? rect(box.x + (box.w - box.h * 0.95) / 2, box.y, box.h * 0.95, box.h) : box, turn);
      return { layers: [photoLayer(ctx, r, { clip: { kind: "arch" }, ...(turn ? { rotation: turn } : {}) })], box: r };
    }
    case "slant": {
      // The cut faces the words; a photo that fills the page is cut on the words' side.
      const depth = region.overPhoto ? 0.12 : 0.2;
      const clip: Clip = { kind: "slant", side: facing, depth };
      return { layers: [photoLayer(ctx, fitTurned(box, turn), { clip, ...(turn ? { rotation: turn } : {}) })], box };
    }
    case "ticket": {
      const r = fitTurned(box, turn);
      const clip: Clip = { kind: "ticket", side: r.w >= r.h ? "left" : "top", depth: 0.07 };
      return { layers: [photoLayer(ctx, r, { clip, radius: 0.04, ...(turn ? { rotation: turn } : {}) })], box: r };
    }
    case "cutout":
      // A product cut out of its background stands free on the page: whole (contained), never cropped, boxed or framed.
      // Drawn from its cutout (cutoutKey); drawableLayout gives a photo without one another frame.
      return { layers: [content.photoCutout && !isEmpty(content.photo) ? cutoutLayer(ctx, box) : photoLayer(ctx, box, { fit: "contain" })], box };
    case "polaroid": {
      // A white card, a soft shadow below it, the photo in its upper part; all turn about the card's centre.
      const angle = turn || 0;
      const card = fitTurned(rect(box.x, box.y, box.w, Math.min(box.h, box.w * 1.22)), angle);
      const cardBox = rect(card.x, box.y + (box.h - card.h) / 2, card.w, card.h);
      const side = cardBox.w * 0.06;
      const photo = rect(cardBox.x + side, cardBox.y + side, cardBox.w - 2 * side, cardBox.h - side - cardBox.h * 0.18);
      const offset = 0.012 * ctx.m.S;
      return {
        layers: [
          shapeLayer("photo-shadow", rect(cardBox.x + offset, cardBox.y + offset * 1.4, cardBox.w, cardBox.h), BLACK, { radius: 0.02, opacity: 0.16, ...(angle ? { rotation: angle } : {}) }),
          shapeLayer("photo-frame", cardBox, WHITE, { radius: 0.02, ...(angle ? { rotation: angle } : {}) }),
          photoLayer(ctx, swung(photo, cardBox, angle), { radius: 0.01, ...(angle ? { rotation: angle } : {}) }),
        ],
        box: cardBox,
      };
    }
  }
}

// The page.

interface PagePart {
  layers: Layer[];
  /** Fields of colour the words must lie wholly inside or wholly outside. */
  fields: Rect[];
}

/**
 * The page in its style. Fields of colour stay off the words (or, a band,
 * hold them whole), so no text ever sits across a colour edge.
 */
function pageParts(ctx: Ctx, region: Regions, words: Rect, pal: Palette): PagePart {
  const { layout, m, colors, content } = ctx;
  const W = m.W;
  const H = m.H;
  const photo = region.photo;
  const style = layout.background;
  const keepOff = (field: Rect) => !intersects(field, grow(words, 0.02 * m.S));
  switch (style) {
    case "solid":
      return { layers: [], fields: [] };
    case "gradient": {
      const angle = [90, 120, 60, 150][layout.seed % 4]!;
      const end = light(pal.page) ? mix(pal.page, colors.primary, 0.16) : mix(pal.page, colors.accent, 0.22);
      return {
        layers: [shapeLayer("page-gradient", rect(0, 0, W, H), light(end) === light(pal.page) && relativeLuminance(end) < relativeLuminance(pal.page) ? end : pal.page, { gradient: { type: "linear", angle, stops: [{ at: 0, color: pal.page }, { at: 1, color: end }] } })],
        fields: [],
      };
    }
    case "spotlight": {
      // A soft glow of the accent behind the photo, or behind the words on a poster.
      const target = photo ?? words;
      const cx = (target.x + target.w / 2) / W;
      const cy = (target.y + target.h / 2) / H;
      const glow = light(pal.page) ? mix(pal.page, colors.accent, 0.3) : mix(pal.page, colors.accent, 0.45);
      return {
        layers: [
          shapeLayer("page-glow", rect(0, 0, W, H), pal.page, {
            gradient: { type: "radial", center: { x: round5(cx), y: round5(cy) }, radius: 0.62, stops: [{ at: 0, color: glow, opacity: 0.9 }, { at: 1, color: glow, opacity: 0 }] },
          }),
        ],
        fields: [],
      };
    }
    case "frame": {
      const edge = Math.max(m.mx, m.my) * 0.42;
      return {
        layers: [shapeLayer("page-frame", rect(edge, edge, W - 2 * edge, H - 2 * edge), pal.page, { stroke: { color: pal.field, width: round5(Math.max(2, 0.005 * m.S) / W) } })],
        fields: [],
      };
    }
    case "duo":
    case "diagonal": {
      const field = duoField(ctx, region, words);
      // On a poster the field holds the words whole; beside a photo it keeps off them.
      const holds = !photo && !region.overPhoto;
      const fits = field && (holds ? field.box.x <= words.x + 0.5 && field.box.y <= words.y + 0.5 && right(field.box) >= right(words) - 0.5 && bottom(field.box) >= bottom(words) - 0.5 : keepOff(field.box));
      // A field that would cover the whole page is no second field at all: the page stays plain.
      const whole = field && field.box.w >= m.W - 1 && field.box.h >= m.H - 1;
      if (!field || !fits || whole || field.box.w < 0.05 * m.S || field.box.h < 0.05 * m.S) return { layers: [], fields: [] };
      const depth = field.depth ?? DIAGONAL_DEPTH;
      const clip: Clip | undefined = style === "diagonal" && depth > 0 ? { kind: "slant", side: field.facing, depth } : undefined;
      return { layers: [shapeLayer("page-field", field.box, pal.field, clip ? { clip } : {})], fields: [field.box] };
    }
    case "band": {
      // A band of brand colour holding the words whole, from edge to edge (stopping at a photo beside them).
      const pad = 0.05 * m.S;
      let x0 = 0;
      let x1 = W;
      if (photo && !region.overPhoto && (region.side === "left" || region.side === "right")) {
        if (region.side === "left") x0 = Math.min(right(photo), words.x - pad);
        else x1 = Math.max(photo.x, right(words) + pad);
      }
      // On a poster the band runs on to the edge the words sit against, a block of colour holding them rather than a stripe in empty page.
      const { v } = anchorParts(layout.text.anchor);
      const reach = !photo && !region.overPhoto ? 0.07 * m.S : pad;
      const y0 = !photo && v === "top" ? 0 : Math.max(0, words.y - reach);
      const y1 = !photo && v === "bottom" ? H : Math.min(H, bottom(words) + reach);
      const band = rect(x0, y0, x1 - x0, y1 - y0);
      if (photo && !region.overPhoto && intersects(band, photo)) return { layers: [], fields: [] };
      return { layers: [shapeLayer("page-band", band, pal.field)], fields: [band] };
    }
    case "generated": {
      // The illustration as the page itself, under a veil of the page colour so words read on it.
      if (isEmpty(content.photo) || region.overPhoto) return { layers: [], fields: [] };
      const image: ImageLayer = { id: "page-image", type: "image", x: 0, y: 0, width: W, height: H, assetId: content.photo, style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } };
      return { layers: [image, shapeLayer("page-veil", rect(0, 0, W, H), pal.page, { opacity: veilOpacity(pal.page, ctx.colors) })], fields: [] };
    }
  }
}

/** How opaque a veil of `color` must be for the kit's text or white to read on it, whatever is under it. */
function veilOpacity(color: string, colors: Colors): number {
  for (let opacity = 0.7; opacity < 0.99; opacity += 0.04) {
    const over = [mix(BLACK, color, opacity), mix(WHITE, color, opacity)];
    if ([colors.text, WHITE, BLACK].some((ink) => over.every((tone) => reads(ink, tone)))) return Math.round(opacity * 100) / 100;
  }
  return 0.96;
}

/** The second field of a duo or diagonal page: behind the photo, or on a poster the side away from the words. */
function duoField(ctx: Ctx, region: Regions, words: Rect): { box: Rect; facing: "left" | "right" | "top" | "bottom"; depth?: number } | null {
  const { m } = ctx;
  const W = m.W;
  const H = m.H;
  const photo = region.photo;
  if (photo && !region.overPhoto) {
    switch (region.side) {
      case "left":
        return { box: rect(0, 0, Math.min(words.x - 0.03 * m.S, photo.x + photo.w * 0.62), H), facing: "right" };
      case "right": {
        const x = Math.max(right(words) + 0.03 * m.S, photo.x + photo.w * 0.38);
        return { box: rect(x, 0, W - x, H), facing: "left" };
      }
      case "top":
        return { box: rect(0, 0, W, Math.min(words.y - 0.03 * m.S, photo.y + photo.h * 0.62)), facing: "bottom" };
      case "bottom": {
        const y = Math.max(bottom(words) + 0.03 * m.S, photo.y + photo.h * 0.38);
        return { box: rect(0, y, W, H - y), facing: "top" };
      }
      default:
        return null;
    }
  }
  if (region.overPhoto) return null;
  // A poster: the field holds the words, from the canvas edge on their side to
  // a little past them, so the colour carries the message rather than sitting
  // empty. A diagonal's cut starts past the words, never under them.
  const { v, h } = anchorParts(ctx.layout.text.anchor);
  const pad = 0.07 * m.S;
  const diagonal = ctx.layout.background === "diagonal";
  /**
   * How long the field runs from its edge to hold `need` of the words, and
   * how deep its cut: the cut starts past the words, and the field stops
   * short of the far side's corners where it can, so the logo has a corner
   * of plain page.
   */
  const reach = (need: number, extent: number, reserve: number) => {
    const most = extent - reserve;
    if (!diagonal) return { length: Math.min(extent, need), depth: 0 };
    if (need / (1 - DIAGONAL_DEPTH) <= most) return { length: need / (1 - DIAGONAL_DEPTH), depth: DIAGONAL_DEPTH };
    const depth = Math.max(0, 1 - need / most);
    // Too shallow a cut reads as a mistake: then the edge runs straight.
    return depth < 0.1 ? { length: Math.min(extent, need), depth: 0 } : { length: most, depth };
  };
  if (m.orient === "wide" || (h !== "center" && v === "middle")) {
    const reserve = 0.3 * W;
    if (h === "right") {
      const { length, depth } = reach(W - (words.x - pad), W, reserve);
      return { box: rect(W - length, 0, length, H), facing: "left", depth };
    }
    const { length, depth } = reach(right(words) + pad, W, reserve);
    return { box: rect(0, 0, length, H), facing: "right", depth };
  }
  const reserve = 0.17 * H;
  if (v === "top") {
    const { length, depth } = reach(bottom(words) + pad, H, reserve);
    return { box: rect(0, 0, W, length), facing: "bottom", depth };
  }
  const { length, depth } = reach(H - (words.y - pad), H, reserve);
  return { box: rect(0, H - length, W, length), facing: "top", depth };
}

/** How deep a diagonal page's cut runs, as a share of its field. */
const DIAGONAL_DEPTH = 0.3;

// Words over a photo.

/** A shade behind words over a full-page photo: solid where the words are, feathering out towards the photo. */
function shadeParts(ctx: Ctx, block: Rect, pal: Palette): Layer[] {
  const { m } = ctx;
  const pad = 0.05 * m.S;
  const { v } = anchorParts(ctx.layout.text.anchor);
  const opacity = veilOpacity(pal.deep, { ...ctx.colors, text: WHITE });
  const top = v === "top" ? 0 : Math.max(0, block.y - pad);
  const end = v === "bottom" ? m.H : Math.min(m.H, bottom(block) + pad);
  const solid = rect(0, top, m.W, end - top);
  const layers: Layer[] = [];
  const feather = 0.16 * m.H;
  // Feathers lie beside the words, never under them, so the words always sit on the solid part.
  if (v !== "top" && solid.y > 1) {
    const y = Math.max(0, solid.y - feather);
    layers.push(
      shapeLayer("page-feather", rect(0, y, m.W, solid.y - y), pal.deep, {
        gradient: { type: "linear", angle: 90, stops: [{ at: 0, color: pal.deep, opacity: 0 }, { at: 1, color: pal.deep, opacity }] },
      }),
    );
  }
  if (v !== "bottom" && bottom(solid) < m.H - 1) {
    const end2 = Math.min(m.H, bottom(solid) + feather);
    layers.push(
      shapeLayer("page-feather-end", rect(0, bottom(solid), m.W, end2 - bottom(solid)), pal.deep, {
        gradient: { type: "linear", angle: 90, stops: [{ at: 0, color: pal.deep, opacity }, { at: 1, color: pal.deep, opacity: 0 }] },
      }),
    );
  }
  layers.push(shapeLayer("page-shade", solid, pal.deep, { opacity }));
  return layers;
}

// The badge.

function badgeParts(ctx: Ctx, at: { x: number; y: number }, pal: Palette, scale = 1): { layers: Layer[]; box: Rect } | null {
  const { content, m, look } = ctx;
  if (isEmpty(content.badge)) return null;
  const value = content.badge;
  const style = ctx.layout.badge;
  const floor = floors(m).text;
  if (style === "number") {
    // The offer as the poster's hero: huge figures in the heading font, no shape behind them, as wide as the column allows.
    const size = Math.max(floors(m).headline, Math.min(m.S * (m.orient === "wide" ? 0.17 : 0.22) * scale, (m.safe.w * 0.94) / Math.max(1, labelEms(value) * 1.04)));
    const width = Math.min(m.safe.w, labelPx(value, size) * 1.04 + 2);
    const height = size * 1.08;
    const box = rect(at.x - width / 2, at.y - height / 2, width, height);
    return {
      layers: [
        textLayer("badge", "badge", box, value, { font: look.fonts.heading, weight: 700, size, minSize: Math.max(floor, size * 0.55), align: "left", verticalAlign: "middle", lineHeight: 1, maxLines: 1 }),
      ],
      box,
    };
  }
  const round = style === "burst" || style === "circle" || style === "stamp";
  const caps = style === "ribbon" || style === "stamp" || style === "burst";
  const drawn = caps ? value.toUpperCase() : value;
  let size = Math.max(floor, m.S * 0.038 * scale);
  const tilt = style === "burst" ? -10 : style === "stamp" ? -8 : style === "ribbon" ? -4 : 0;
  if (round) {
    const spacing = caps ? 0.04 : 0;
    const middle = style === "burst" ? 0.56 : 0.64;
    // A price or a word is never broken across lines ("₩39,00" over "0"), so the widest word sets a floor on the width.
    const widestWord = (at: number) => Math.max(0, ...drawn.split(/\s+/).filter(Boolean).map((word) => labelPx(word, at, spacing)));
    // Wide enough that the label takes at most two lines in its middle, and its widest word one.
    let d = Math.max(m.S * 0.2 * scale, Math.min(m.S * 0.3, Math.max(labelPx(drawn, size, spacing) / 1.7, widestWord(size) * 1.06) / 0.58 + size));
    const tooWide = (at: number) => labelPx(drawn, at, spacing) > 2 * d * middle * 0.95 || widestWord(at) > d * middle * 0.95;
    while (tooWide(size) && size > floor) size = Math.max(floor, size * 0.94);
    // A long word at the smallest size widens the badge a little more rather than break.
    d = Math.max(d, size * 2.6 / middle, Math.min(m.S * 0.34, widestWord(size) / (middle * 0.95)));
    const box = rect(at.x - d / 2, at.y - d / 2, d, d);
    const label = inset(box, (d * (1 - middle)) / 2);
    const layers: Layer[] = [];
    if (style === "burst") layers.push(shapeLayer("badge-shape", box, pal.accent, { kind: "burst", points: 18, depth: 0.84, rotation: tilt }));
    else layers.push(shapeLayer("badge-shape", box, pal.accent, { kind: "ellipse", ...(tilt ? { rotation: tilt } : {}) }));
    if (style === "stamp") layers.push(shapeLayer("badge-ring", inset(box, d * 0.06), WHITE, { kind: "ring", depth: 0.05, opacity: 0.9, rotation: tilt }));
    layers.push(
      textLayer("badge", "badge", label, value, {
        font: look.fonts.heading,
        weight: 700,
        size,
        minSize: floor,
        align: "center",
        verticalAlign: "middle",
        lineHeight: 1.04,
        maxLines: 2,
        ...(caps ? { uppercase: true, letterSpacing: 0.04 } : {}),
        ...(tilt ? { rotation: tilt } : {}),
      }),
    );
    return { layers, box: fitBounds(box, tilt) };
  }
  // Pill, ribbon and tag are as wide as their words.
  const height = size * 2.3;
  // A tag keeps its shape but no punched hole: drawn small, the hole read as a stray dot in the badge.
  const hole = 0;
  const padX = style === "ribbon" ? height * 0.5 : height * 0.48;
  const labelWidth = labelPx(drawn, size, caps ? 0.04 : 0) * 1.04 + 2;
  const width = labelWidth + 2 * padX + (hole ? hole + padX * 0.5 : 0);
  const box = rect(at.x - width / 2, at.y - height / 2, width, height);
  const layers: Layer[] = [shapeLayer("badge-shape", box, pal.accent, { radius: style === "pill" ? 0.5 : style === "tag" ? 0.22 : 0, ...(tilt ? { rotation: tilt } : {}) })];
  if (hole) layers.push(shapeLayer("badge-hole", rect(box.x + padX * 0.6, box.y + (height - hole) / 2, hole, hole), pal.page, { kind: "ellipse" }));
  const labelX = box.x + padX + (hole ? hole + padX * 0.5 : 0);
  layers.push(
    textLayer("badge", "badge", rect(labelX, box.y, labelWidth, height), value, {
      font: look.fonts.heading,
      weight: 700,
      size,
      minSize: floor,
      align: "center",
      verticalAlign: "middle",
      lineHeight: 1.05,
      maxLines: 1,
      ...(caps ? { uppercase: true, letterSpacing: 0.04 } : {}),
      ...(tilt ? { rotation: tilt } : {}),
    }),
  );
  return { layers, box: fitBounds(box, tilt) };
}

/** The upright box a box turned `degrees` about its centre covers. */
function fitBounds(r: Rect, degrees: number): Rect {
  if (!degrees) return r;
  const radians = (degrees * Math.PI) / 180;
  const w = Math.abs(r.w * Math.cos(radians)) + Math.abs(r.h * Math.sin(radians));
  const h = Math.abs(r.w * Math.sin(radians)) + Math.abs(r.h * Math.cos(radians));
  return rect(r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
}


// The logo.

/** The logo's box in base pixels, as the templates size it. */
function logoSize(m: Metrics): { w: number; h: number } {
  switch (m.orient) {
    case "wide":
      return { w: 0.1 * m.W, h: 0.1 * m.H };
    case "square":
      return { w: 0.16 * m.W, h: 0.06 * m.H };
    case "portrait":
      return { w: 0.17 * m.W, h: 0.05 * m.H };
    case "tall":
      return { w: 0.22 * m.W, h: 0.04 * m.H };
  }
}

/** The logo's clear space: a quarter of its height on every side; the chip art.ts may draw behind it stays inside (its padding is 0.2). */
const clearZone = (r: Rect): Rect => grow(r, r.h * 0.25);

type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

function cornerBox(m: Metrics, corner: Corner, w: number, h: number): Rect {
  const top = m.orient === "tall" ? 0.1 * m.H : m.my;
  const x = corner.endsWith("left") ? m.mx : m.W - m.mx - w;
  const y = corner.startsWith("top") ? top : m.H - top - h;
  return rect(x, y, w, h);
}

/** Corners for the logo, best first: away from the words vertically, on their side horizontally. */
function logoCorners(layout: Composition): Corner[] {
  const { v, h } = anchorParts(layout.text.anchor);
  const side = h === "right" || (h === "center" && layout.text.align === "right") ? "right" : "left";
  const other = side === "left" ? "right" : "left";
  const away = v === "top" ? "bottom" : "top";
  const near = away === "top" ? "bottom" : "top";
  return [`${away}-${side}`, `${away}-${other}`, `${near}-${other}`, `${near}-${side}`] as Corner[];
}

// Decoration.

const MOTIF_STEPS = [1, 0.75, 0.55, 0.4];

interface MotifContext {
  /** What decoration keeps off. */
  keepOff: Rect[];
  /** Decoration drawn over the photo turns white so it shows on the picture. */
  photo: Rect | null;
}

/** The shapes of one motif filling `box`; ids are numbered from `prefix`. */
function motifPieces(ctx: Ctx, kind: Exclude<Motif, "none">, box: Rect, color: string, opacity: number, corner: Corner | null, random: () => number): ShapeLayer[] {
  const { m, colors } = ctx;
  const pattern = Math.round(Math.min(0.85, opacity * 0.8) * 100) / 100;
  const spacing = round5((0.026 * m.S) / m.W);
  const d = Math.min(box.w, box.h);
  const sq = (cx: number, cy: number, size: number) => rect(cx - size / 2, cy - size / 2, size, size);
  // Pieces gather towards the corner they belong to.
  const toward = corner ? { x: corner.endsWith("left") ? box.x + d / 2 : right(box) - d / 2, y: corner.startsWith("top") ? box.y + d / 2 : bottom(box) - d / 2 } : { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  switch (kind) {
    case "rings":
      return [1, 0.72, 0.46].map((share, i) => shapeLayer(`motif-ring-${i + 1}`, sq(toward.x, toward.y, d * share), color, { kind: "ring", depth: 0.05 + 0.02 * i, opacity }));
    case "dots":
      return [shapeLayer("motif-dots", box, color, { kind: "dots", spacing, opacity: pattern })];
    case "grid":
      return [shapeLayer("motif-grid", box, color, { kind: "grid", spacing: round5(spacing * 1.4), opacity: pattern * 0.8 })];
    case "stripes":
      return [shapeLayer("motif-stripes", box, color, { kind: "lines", spacing: round5(spacing * 0.9), opacity: pattern })];
    case "lines": {
      const thick = Math.max(3, 0.012 * m.S);
      const step = thick * 3.2;
      const lengths = [1, 0.7, 0.45];
      const startY = corner?.startsWith("bottom") ? bottom(box) - step * 3 : box.y + step * 0.5;
      return lengths.map((share, i) => {
        const w = box.w * share;
        const x = corner?.endsWith("right") ? right(box) - w : box.x;
        return shapeLayer(`motif-line-${i + 1}`, rect(x, startY + i * step, w, thick), color, { radius: 0.5, opacity });
      });
    }
    case "waves": {
      const across = box.w >= box.h;
      const count = 2;
      return Array.from({ length: count }, (_, i) => {
        const r = across ? rect(box.x, box.y + (box.h / count) * i, box.w, box.h / count) : rect(box.x + (box.w / count) * i, box.y, box.w / count, box.h);
        return shapeLayer(`motif-wave-${i + 1}`, r, color, { clip: { kind: "wave", depth: 0.32, seed: ctx.layout.seed + i * 7, ...(across ? {} : { side: "left" as const }) }, opacity: opacity * (1 - i * 0.3) });
      });
    }
    case "burst":
      return [
        shapeLayer("motif-burst", sq(toward.x, toward.y, d * 0.9), color, { kind: "burst", points: 14, depth: 0.62, opacity, rotation: Math.round(random() * 30) }),
      ];
    case "blobs":
      return [
        shapeLayer("motif-blob-1", sq(toward.x, toward.y, d), color, { kind: "blob", seed: ctx.layout.seed + 5, opacity: opacity * 0.8 }),
        shapeLayer("motif-blob-2", sq(box.x + box.w / 2 + (toward.x - box.x - box.w / 2) * -0.6, box.y + box.h / 2 + (toward.y - box.y - box.h / 2) * -0.6, d * 0.36), colors.secondary, {
          kind: "blob",
          seed: ctx.layout.seed + 11,
          opacity: opacity * 0.7,
        }),
      ];
    case "arc": {
      const side = corner?.startsWith("top") ? "top" : "bottom";
      return [1, 0.66].map((share, i) => {
        const w = box.w * share;
        const h = Math.min(box.h, w / 2);
        const x = box.x + (box.w - w) / 2;
        const y = side === "top" ? box.y : bottom(box) - h;
        return shapeLayer(`motif-arc-${i + 1}`, rect(x, y, w, h), i === 0 ? color : colors.secondary, { clip: { kind: "arc", side, depth: 0.2 }, opacity });
      });
    }
    case "confetti": {
      const tones = [color, colors.secondary, colors.primary];
      return Array.from({ length: 6 }, (_, i) => {
        const size = d * (0.08 + random() * 0.08);
        const cx = box.x + size / 2 + random() * Math.max(0, box.w - size);
        const cy = box.y + size / 2 + random() * Math.max(0, box.h - size);
        const round = i % 3 === 0;
        const r = round ? sq(cx, cy, size * 0.7) : rect(cx - size / 2, cy - size * 0.2, size, size * 0.4);
        return shapeLayer(`motif-confetti-${i + 1}`, r, tones[i % tones.length]!, {
          ...(round ? { kind: "ellipse" as const } : { radius: 0.3, rotation: Math.round(random() * 160 - 80) }),
          opacity: Math.min(1, opacity + 0.1),
        });
      });
    }
    case "sparkles":
      return [
        [0, 0, 0.62],
        [0.55, 0.5, 0.34],
        [0.2, 0.7, 0.22],
      ].map(([fx, fy, share], i) => {
        const size = d * share!;
        const cx = corner?.endsWith("right") ? right(box) - d * fx! - size / 2 : box.x + d * fx! + size / 2;
        const cy = corner?.startsWith("bottom") ? bottom(box) - d * fy! - size / 2 : box.y + d * fy! + size / 2;
        return shapeLayer(`motif-sparkle-${i + 1}`, sq(cx, cy, size), color, { clip: { kind: "sparkle" }, opacity });
      });
  }
}

/** A corner area for a motif, flush with the canvas edges. */
function cornerArea(m: Metrics, corner: Corner, size: number): Rect {
  const x = corner.endsWith("left") ? 0 : m.W - size;
  const y = corner.startsWith("top") ? 0 : m.H - size;
  return rect(x, y, size, size);
}

/**
 * The motif at its place, kept off everything that is read. A piece that
 * cannot keep clear at any size is left out: decoration is never worth a
 * word or the logo.
 */
function motifParts(ctx: Ctx, pal: Palette, mc: MotifContext): { behind: Layer[]; front: Layer[] } {
  const { layout, m } = ctx;
  const kind = layout.motif.kind;
  if (kind === "none") return { behind: [], front: [] };
  const intensity = layout.motif.intensity;
  const opacity = Math.round((0.28 + 0.62 * intensity) * 100) / 100;
  const random = seededRandom(layout.seed * 31 + 7);
  const clearOf = (piece: Layer) => mc.keepOff.every((box) => !intersects(fitBounds(area(piece), piece.type === "shape" ? (piece.style.rotation ?? 0) : 0), box));
  const onCanvas = (piece: Layer) => piece.x >= -0.01 && piece.y >= -0.01 && right(area(piece)) <= m.W + 0.01 && bottom(area(piece)) <= m.H + 0.01;
  const colorAt = (r: Rect) => (mc.photo && intersects(r, mc.photo) ? WHITE : pal.motif);

  /** The biggest step of a corner group that keeps clear. */
  const group = (corner: Corner, base: number, alpha: number): ShapeLayer[] => {
    for (const step of MOTIF_STEPS) {
      const box = cornerArea(m, corner, base * step);
      const pieces = motifPieces(ctx, kind, box, colorAt(box), alpha, corner, random);
      if (pieces.every((piece) => clearOf(piece) && onCanvas(piece))) return pieces;
    }
    return [];
  };
  const base = m.S * (0.28 + 0.16 * intensity);
  const place = layout.motif.place;
  switch (place) {
    case "top-left":
    case "top-right":
    case "bottom-left":
    case "bottom-right":
      return { behind: [], front: group(place, base, opacity) };
    case "edges": {
      const thin = m.S * (0.05 + 0.04 * intensity);
      if (kind === "dots" || kind === "grid" || kind === "stripes" || kind === "lines" || kind === "waves") {
        // Strips along two opposite edges, the long way round the canvas.
        const across = m.orient !== "wide";
        const strips = across ? [rect(0, 0, m.W, thin), rect(0, m.H - thin, m.W, thin)] : [rect(0, 0, thin, m.H), rect(m.W - thin, 0, thin, m.H)];
        const pieces: ShapeLayer[] = [];
        strips.forEach((strip, index) => {
          for (const keep of [1, 0.5]) {
            const r = across ? rect(index === 0 ? strip.x : right(strip) - strip.w * keep, strip.y, strip.w * keep, strip.h) : rect(strip.x, index === 0 ? strip.y : bottom(strip) - strip.h * keep, strip.w, strip.h * keep);
            const found = motifPieces(ctx, kind, r, colorAt(r), opacity, index === 0 ? "top-left" : "bottom-right", random).map((piece) => ({ ...piece, id: `${piece.id}-${index + 1}` }));
            if (found.every((piece) => clearOf(piece) && onCanvas(piece))) {
              pieces.push(...found);
              break;
            }
          }
        });
        return { behind: [], front: pieces };
      }
      const a = group("top-left", base * 0.8, opacity).map((piece) => ({ ...piece, id: `${piece.id}-1` }));
      const b = group("bottom-right", base * 0.8, opacity).map((piece) => ({ ...piece, id: `${piece.id}-2` }));
      return { behind: [], front: [...a, ...b] };
    }
    case "behind": {
      // Large and quiet, behind the photo (or the middle of a poster), under everything else.
      const target = mc.photo ?? rect(0, 0, m.W, m.H);
      const cx = target.x + target.w / 2;
      const cy = target.y + target.h / 2;
      for (const step of MOTIF_STEPS) {
        const size = Math.min(m.W, m.H, Math.max(target.w, target.h) * 1.15) * step;
        const box = rect(Math.min(Math.max(0, cx - size / 2), m.W - size), Math.min(Math.max(0, cy - size / 2), m.H - size), size, size);
        const pieces = motifPieces(ctx, kind, box, pal.motif, Math.round(opacity * 0.45 * 100) / 100, null, random);
        const keepOffWords = mc.keepOff.slice(0, -1);
        if (pieces.every((piece) => onCanvas(piece) && keepOffWords.every((r) => !intersects(area(piece), r)))) return { behind: pieces, front: [] };
      }
      return { behind: [], front: [] };
    }
  }
}

// Colouring the words.

const sampleAs = (tone: string) => () => tone;

/**
 * Each text coloured to read on what is behind it at 4.5:1, judged with any
 * photo under it taken as pure black and as pure white, so the colour reads
 * whatever the photo shows. The preferred colour wins when it reads.
 */
function inked(scene: Scene, preferred: Map<string, string[]>, colors: Colors): Scene {
  const layers = [...scene.layers];
  layers.forEach((layer, index) => {
    if (layer.type !== "text") return;
    const current: Scene = { ...scene, layers };
    const behind = [backdropColor(current, index, sampleAs(BLACK)), backdropColor(current, index, sampleAs(WHITE))].filter((tone): tone is string => tone !== null);
    const candidates = [...(preferred.get(layer.id) ?? []), colors.text, WHITE, BLACK];
    const pick =
      candidates.find((ink) => behind.every((tone) => reads(ink, tone))) ??
      candidates.reduce((best, ink) => (Math.min(...behind.map((tone) => contrastRatio(ink, tone))) > Math.min(...behind.map((tone) => contrastRatio(best, tone))) ? ink : best));
    layers[index] = { ...layer, style: { ...layer.style, color: pick } };
  });
  return { ...scene, layers };
}

// Converting to the scene's fractions.

function toFractions(layers: Layer[], m: Metrics): Layer[] {
  return layers.map((layer): Layer => {
    // Edges are rounded, not sizes, so a box flush with the canvas edge stays on it.
    const x = Math.max(0, round5(layer.x / m.W));
    const y = Math.max(0, round5(layer.y / m.H));
    const geometry = { x, y, width: Math.min(1, round5((layer.x + layer.width) / m.W)) - x, height: Math.min(1, round5((layer.y + layer.height) / m.H)) - y };
    if (layer.type === "text") {
      return { ...layer, ...geometry, style: { ...layer.style, size: round5(layer.style.size / m.W), minSize: round5(layer.style.minSize / m.W) } };
    }
    return { ...layer, ...geometry } as Layer;
  });
}

// Carousels.

/**
 * The calmer variant of a cover's composition for the reading slides and
 * the closing slide: the same type, decoration and button, without the photo
 * and with the words set to read, so a swipe through feels like one piece.
 */
export function calmVariant(layout: Composition, kind: "content" | "closing"): Composition {
  const { h } = anchorParts(layout.text.anchor);
  const loud = new Set<HeadlineStyle>(["huge", "outlined", "marker", "boxed"]);
  const headline = loud.has(layout.text.headline) ? "bold" : layout.text.headline;
  const background = ["solid", "gradient", "frame"].includes(layout.background) ? layout.background : "solid";
  if (kind === "content") {
    return {
      ...layout,
      photo: { ...layout.photo, placement: "none", tilt: 0 },
      background,
      // The words hold the middle of the slide, on the cover's side, rather than hang from its top.
      text: { anchor: h === "center" ? "center" : `middle-${h}`, align: layout.text.align, panel: "none", headline, scale: "balanced" },
      motif: { kind: layout.motif.kind, place: h === "right" ? "bottom-left" : "bottom-right", intensity: Math.max(0.1, Math.round(layout.motif.intensity * 5) / 10) },
    };
  }
  return {
    ...layout,
    photo: { ...layout.photo, placement: "none", tilt: 0 },
    background: "solid",
    text: { anchor: "center", align: "center", panel: "none", headline, scale: "balanced" },
    motif: { kind: layout.motif.kind, place: "edges", intensity: Math.max(0.1, Math.round(layout.motif.intensity * 7) / 10) },
  };
}

/** The closing slide turns to the brand colour: the primary becomes the page. */
function brandPage(colors: Colors): Colors {
  const page = colors.primary;
  const ink = [colors.background, colors.text, WHITE, BLACK].find((tone) => reads(tone, page)) ?? WHITE;
  return { ...colors, background: page, primary: ink, text: ink };
}

// The whole frame.

/**
 * The least scale each placement draws its photo at, however far it gives
 * way: a photo smaller than this reads as a stamp floating on the page rather
 * than part of the design.
 */
const PHOTO_PRESENCE: Record<Composition["photo"]["placement"], number> = {
  full: 0.3,
  left: 0.42,
  right: 0.42,
  top: 0.42,
  bottom: 0.42,
  inset: 0.42,
  corner: 0.42,
  band: 0.42,
  none: 0.3,
};

/**
 * One attempt at the frame: regions, words, logo, badge, decoration. Why
 * not, when something does not fit, so the caller retries with a smaller
 * photo, more room kept for the logo, or the offer above the words.
 */
function attempt(ctx: Ctx, options: { photoScale: number; level: number; logoRow: boolean; eyebrow: boolean }): Built | string {
  const { layout, m, look, content, colors } = ctx;
  const pal = palette(colors);
  // The photo gives way a step at a time, never below the size that keeps it a presence on the page.
  const least = PHOTO_PRESENCE[layout.photo.placement];
  const scaled: Composition = { ...layout, photo: { ...layout.photo, scale: Math.min(1, Math.max(least, layout.photo.scale * options.photoScale)) } };
  const region = regions(scaled, m, layout.background === "frame");
  if (region.free.w <= 0 || region.free.h <= 0) return "no room for words";
  // Words over a framed photo that fills the page sit on a card over its edge; the frame ends under the card.
  const framedPage = region.overPhoto && !(region.bleed.left || region.bleed.right || region.bleed.top || region.bleed.bottom);
  const sub: Ctx = { ...ctx, layout: framedPage && layout.text.panel === "none" ? { ...scaled, text: { ...scaled.text, panel: "card" } } : scaled };

  // The logo first, when the words need its corner: then it takes a row of its own.
  const showLogo = look.hasLogo && ctx.kind !== "content";
  const size = readableLogo(logoSize(m), m.S, look.logoScale);
  let room = region.free;
  let reserved: Rect | null = null;
  if (showLogo && options.logoRow) {
    // The first corner off the photo, unless the photo is the page.
    const corners = logoCorners(layout).map((corner) => ({ corner, box: cornerBox(m, corner, size.w, size.h) }));
    const { corner, box } = corners.find((option) => region.overPhoto || !region.photo || !intersects(clearZone(option.box), region.photo)) ?? corners[0]!;
    reserved = box;
    const zone = clearZone(box);
    if (corner.startsWith("top")) {
      const top = Math.max(room.y, bottom(zone) + 0.02 * m.S);
      room = rect(room.x, top, room.w, bottom(room) - top);
    } else {
      const end = Math.min(bottom(room), zone.y - 0.02 * m.S);
      room = rect(room.x, room.y, room.w, end - room.y);
    }
  }
  // As a last resort the offer leads the words, as a tag above the headline, rather than sit on anything.
  // A round badge leads as a pill: a disc would take a whole row of the column.
  const eyebrowCtx: Ctx | null =
    options.eyebrow && !isEmpty(content.badge) ? { ...sub, layout: { ...sub.layout, badge: ["burst", "circle", "stamp"].includes(sub.layout.badge) ? "pill" : sub.layout.badge } } : null;
  // The poster's number gives way with the words, a step at a time.
  const eyebrowScale = eyebrowCtx?.layout.badge === "number" ? ([1, 0.78, 0.6][options.level] ?? 0.6) : 0.9;
  const eyebrowProbe = eyebrowCtx ? badgeParts(eyebrowCtx, { x: 0, y: 0 }, pal, eyebrowScale) : null;
  const eyebrowGap = 0.03 * m.S;
  const laid = layoutWords(sub, room, pal, options.level, eyebrowProbe ? eyebrowProbe.box.h + eyebrowGap : 0, false, region.overPhoto);
  if (typeof laid === "string") return `words do not fit: ${laid}`;
  const { block } = laid;

  const panel = panelParts(sub, block.bounds, block.pad, region.overPhoto ? null : region.photo, pal);
  let shown = region;
  if (framedPage && region.photo && panel.box) {
    const p = region.photo;
    const mid = { x: panel.box.x + panel.box.w / 2, y: panel.box.y + panel.box.h / 2 };
    let trimmed = p;
    if (region.side === "top") trimmed = rect(p.x, p.y, p.w, mid.y - p.y);
    else if (region.side === "bottom") trimmed = rect(p.x, mid.y, p.w, bottom(p) - mid.y);
    else if (region.side === "left") trimmed = rect(p.x, p.y, mid.x - p.x, p.h);
    else if (region.side === "right") trimmed = rect(mid.x, p.y, right(p) - mid.x, p.h);
    if (trimmed.w < 0.25 * m.S || trimmed.h < 0.25 * m.S) return "no room for the photo";
    shown = { ...region, photo: trimmed };
  }
  const photo = photoParts(sub, shown);
  const wordsArea = panel.box ?? grow(block.bounds, 0.01 * m.S);

  // Words that cross onto a photo they do not fully sit on would have no single backdrop.
  if (photo && !region.overPhoto && intersects(photo.box, wordsArea)) return "words cross the photo";

  // The page, painted around the words.
  const page = pageParts(sub, region, wordsArea, pal);
  // No text may sit across a field's edge.
  for (const field of page.fields) {
    for (const box of block.boxes) if (intersects(field, box) && !(field.x <= box.x + 0.5 && field.y <= box.y + 0.5 && right(field) >= right(box) - 0.5 && bottom(field) >= bottom(box) - 0.5)) return "words cross a field";
  }

  // The logo: a corner clear of the words and the photo (unless the photo is the page), off the page's fields where it can be.
  let logoBox: Rect | null = null;
  if (showLogo) {
    const blocked = (box: Rect) => {
      const zone = clearZone(box);
      if (zone.x < -0.5 || zone.y < -0.5 || right(zone) > m.W + 0.5 || bottom(zone) > m.H + 0.5) return true;
      if (block.boxes.some((r) => intersects(zone, r)) || intersects(zone, block.bounds)) return true;
      // On a band or tab the logo may sit wholly inside it, never half on and half off.
      if (panel.box && intersects(zone, panel.box)) {
        const within = zone.x >= panel.box.x && zone.y >= panel.box.y && right(zone) <= right(panel.box) && bottom(zone) <= bottom(panel.box);
        if (!(within && (layout.text.panel === "band" || layout.text.panel === "tab"))) return true;
      }
      return Boolean(photo && !region.overPhoto && intersects(zone, photo.box));
    };
    const corners = [...(reserved ? [reserved] : []), ...logoCorners(layout).map((corner) => cornerBox(m, corner, size.w, size.h))].filter((box) => !blocked(box));
    logoBox = corners.find((box) => page.fields.every((field) => !intersects(clearZone(box), field))) ?? corners[0] ?? null;
    if (!logoBox) return "no corner for the logo";
  }
  const logoZone = logoBox ? clearZone(logoBox) : null;


  // Words straight on a full-page photo get a shade that feathers out into it.
  const over: Layer[] = region.overPhoto && !framedPage && layout.text.panel === "none" ? shadeParts(sub, block.bounds, pal) : [];
  // A glass panel over a photo needs to be opaque enough for its words, whatever the photo shows.
  const under = panel.layers.map((layer): Layer => {
    if (layer.id === "panel" && layer.type === "shape" && layout.text.panel === "glass" && (region.overPhoto || layout.background === "generated")) {
      return { ...layer, style: { ...layer.style, opacity: veilOpacity(layer.style.fill, colors) } };
    }
    return layer;
  });

  // The badge: on a corner of the photo where it can straddle the edge, else a free corner of the page.
  // A badge may sit over a panel's corner like a sticker, but never on a word, the button or the logo's
  // clear space, and never across the split between two fields of the page (lib/design/layout/rules.ts).
  const keepOffBadge = [...block.boxes, ...(logoZone ? [logoZone] : [])];
  let badge: { layers: Layer[]; box: Rect } | null = null;
  if (!isEmpty(content.badge)) {
    // Never on the photo's own edge like a sticker: a badge there covered the product (lib/design/layout/rules.ts).
    const spots: { x: number; y: number }[] = [];
    // On a corner of the panel (or of the words), straddling its edge.
    const card = panel.box ?? block.bounds;
    const lift = 0.03 * m.S;
    spots.push({ x: right(card) - lift, y: card.y }, { x: card.x + lift, y: card.y }, { x: right(card) - lift, y: bottom(card) }, { x: card.x + lift, y: bottom(card) });
    const safe = m.safe;
    const corners: Corner[] = ["top-right", "top-left", "bottom-right", "bottom-left"];
    for (const scale of [1, 0.82]) {
      const probe = badgeParts(sub, { x: 0, y: 0 }, pal, scale);
      if (!probe) break;
      const half = { w: probe.box.w / 2, h: probe.box.h / 2 };
      const places = [
        ...spots,
        ...corners.map((corner) => ({ x: corner.endsWith("left") ? safe.x + half.w : right(safe) - half.w, y: corner.startsWith("top") ? safe.y + half.h : bottom(safe) - half.h })),
        // The middle of each edge, last.
        { x: safe.x + safe.w / 2, y: safe.y + half.h },
        { x: safe.x + safe.w / 2, y: bottom(safe) - half.h },
        { x: safe.x + half.w, y: safe.y + safe.h / 2 },
        { x: right(safe) - half.w, y: safe.y + safe.h / 2 },
      ];
      for (const at of places) {
        const candidate = badgeParts(sub, at, pal, scale);
        if (!candidate) continue;
        const b = candidate.box;
        const inSafe = b.x >= safe.x - 0.5 && b.y >= safe.y - 0.5 && right(b) <= right(safe) + 0.5 && bottom(b) <= bottom(safe) + 0.5;
        const clear = keepOffBadge.every((r) => !intersects(grow(b, 0.012 * m.S), r));
        // Off the photo wholly; on a photo that is the whole page, off its subject.
        const subjectClear = !photo || !intersects(b, region.overPhoto ? subject(photo.box) : photo.box);
        if (inSafe && clear && subjectClear && !straddles(b, page.fields)) {
          badge = candidate;
          break;
        }
      }
      if (badge) break;
    }
    if (eyebrowCtx && eyebrowProbe) {
      const words = block.bounds;
      // A long offer ("Dec 1 – Dec 25, 2026") is set smaller to fit its column, and never runs past the safe margins.
      const fit = Math.min(1, Math.min(room.w, m.safe.w) / eyebrowProbe.box.w);
      const scale = eyebrowScale * fit;
      const probe = fit < 1 ? (badgeParts(eyebrowCtx, { x: 0, y: 0 }, pal, scale) ?? eyebrowProbe) : eyebrowProbe;
      const half = probe.box.w / 2;
      const wanted = layout.text.align === "right" ? right(words) - half : layout.text.align === "center" ? words.x + words.w / 2 : words.x + half;
      const x = half * 2 >= m.safe.w ? m.safe.x + m.safe.w / 2 : Math.min(Math.max(wanted, m.safe.x + half), m.safe.x + m.safe.w - half);
      badge = badgeParts(eyebrowCtx, { x, y: words.y + probe.box.h / 2 }, pal, scale);
    }
    // Nowhere free: the offer goes above the headline, in the column, rather than over anything.
    if (!badge) {
      const probe = badgeParts(sub, { x: 0, y: 0 }, pal, 0.82);
      const words = block.bounds;
      if (probe && words.y - probe.box.h - 0.02 * m.S >= m.safe.y && !layout.text.panel.match(/band|tab/)) {
        const x = layout.text.align === "right" ? right(words) - probe.box.w / 2 : layout.text.align === "center" ? words.x + words.w / 2 : words.x + probe.box.w / 2;
        const placed = badgeParts(sub, { x, y: words.y - 0.02 * m.S - probe.box.h / 2 }, pal, 0.82);
        if (placed && keepOffBadge.every((r) => !intersects(placed.box, r)) && (!photo || !intersects(placed.box, photo.box) || region.overPhoto) && !straddles(placed.box, page.fields)) badge = placed;
      }
      if (!badge) return page.fields.length > 0 ? "no place for the badge off the page's split" : "no place for the badge";
    }
  }

  // Decoration keeps off the words, the logo, the badge and the photo's subject.
  const keepOff = [
    ...block.boxes.map((r) => grow(r, 0.015 * m.S)),
    ...(panel.box ? [panel.box] : []),
    ...(badge ? [grow(badge.box, 0.01 * m.S)] : []),
    ...(photo ? [subject(photo.box)] : []),
    ...(logoZone ? [logoZone] : []),
  ];
  const motif = motifParts(sub, pal, { keepOff, photo: photo?.box ?? null });

  const layers: Layer[] = [
    ...page.layers,
    ...motif.behind,
    ...(photo?.layers ?? []),
    ...over,
    ...motif.front,
    ...under,
    ...block.layers,
    ...(badge?.layers ?? []),
    ...(logoBox ? [{ id: "logo", type: "logo", slot: "logo", x: logoBox.x, y: logoBox.y, width: logoBox.w, height: logoBox.h, style: { fit: "contain", align: logoBox.x + logoBox.w / 2 < m.W / 2 ? "left" : "right" } } satisfies LogoLayer] : []),
  ];

  // Preferred colours: brand colour for a headline on the page, white on shades.
  const preferred = new Map<string, string[]>();
  const headlineInk = layout.text.headline === "marker" ? [] : [colors.primary];
  preferred.set("headline", headlineInk);
  preferred.set("subhead", [mix(colors.text, colors.background, 0.18)]);
  const scene: Scene = { ratio: m.ratio, background: pal.page, layers: toFractions(layers, m) };
  const coloured = inked(scene, preferred, colors);
  // A boxed headline's frame is drawn in the headline's own colour, so it shows on any page.
  const ink = coloured.layers.find((layer) => layer.id === "headline");
  const layersOut = coloured.layers.map((layer): Layer =>
    layer.id === "headline-box" && layer.type === "shape" && layer.style.stroke && ink?.type === "text" ? { ...layer, style: { ...layer.style, stroke: { ...layer.style.stroke, color: ink.style.color } } } : layer,
  );
  return { background: coloured.background, layers: layersOut };
}

/**
 * The scene for one frame of a composed post. Carousel slides after the
 * cover use the calmer variant, and the closing slide turns to the brand
 * colour. When the words do not fit beside a large photo, the photo gives
 * way a step at a time; when no corner is free for the logo, it gets a row
 * of its own; as a last resort the words shrink to their smallest sizes.
 */
export function buildComposed(layout: Composition, kind: FrameKind, ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  return compose(layout, kind, ratio, look, content).built;
}

/**
 * Why the composition could not be drawn as chosen, attempt by attempt: empty
 * when the first attempt drew it. For the tests and the gallery, so a layout
 * that quietly fell back to a smaller photo or a plain poster shows.
 */
export function composedFallbacks(layout: Composition, kind: FrameKind, ratio: Ratio, look: TemplateLook, content: TemplateContent): string[] {
  return compose(layout, kind, ratio, look, content).reasons;
}

/**
 * A layout as it can be drawn with this photo at this size. A cutout frame
 * needs a photo with its background removed: a studio shot without one is
 * never boxed on a coloured page, it runs edge to edge instead. An ad layout
 * with the photo down one side stacks it on a story (a side column is a
 * sliver there), and a cutout stands below its words on an upright canvas.
 */
export function drawableLayout(layout: Composition, ratio: Ratio, content: Pick<TemplateContent, "photo" | "photoCutout"> & Partial<Pick<TemplateContent, "badge">>): Composition {
  let out = layout;
  if (out.photo.shape === "cutout" && !(content.photoCutout && !isEmpty(content.photo))) {
    out = { ...out, photo: { ...out.photo, shape: "rect", scale: Math.max(out.photo.scale, 0.5), tilt: 0 }, background: out.background === "generated" ? "solid" : out.background };
  }
  if (!out.preset) return out;
  const m = metrics(ratio);
  const sideways = out.photo.placement === "left" || out.photo.placement === "right";
  const preset = out.preset;
  // Each layout keeps an arrangement of its own at every size, so split, caption, luxe and cutout never collapse into one picture.
  if (sideways && m.orient === "tall") {
    if (preset === "cutout" || out.photo.shape === "cutout") {
      // The product large in the lower part, the words above it.
      out = { ...out, photo: { ...out.photo, placement: "bottom", scale: 0.62 }, text: { ...out.text, anchor: "top-left", align: "left" } };
    } else if (preset === "luxe") {
      // A framed picture in the upper half, quiet centred words under it.
      out = { ...out, photo: { ...out.photo, placement: "top", scale: 0.52 }, text: { ...out.text, anchor: "bottom", align: "center" } };
    } else {
      // Split: the photo edge to edge over the top, the words on the brand's field below.
      out = { ...out, photo: { ...out.photo, placement: "top", scale: 0.6 }, text: { ...out.text, anchor: out.text.align === "center" ? "bottom" : "bottom-left" } };
    }
  } else if (preset === "caption" && m.orient === "tall") {
    // A story: the photo over the top, the words centred in the band below (split's sit flush left).
    out = { ...out, text: { ...out.text, anchor: "bottom", align: "center" } };
  } else if (preset === "poster" && out.photo.placement !== "none") {
    // The offer stays the hero; the product keeps a place: edge to edge on the right of a banner, a strip below on a story.
    // (A square or portrait has no height for a strip under the huge number and the words: the offer alone is the hero there.)
    if (m.orient === "wide") out = { ...out, photo: { ...out.photo, placement: "right", scale: 0.42 }, text: { ...out.text, anchor: "middle-left", align: "left" } };
    else if (m.orient === "tall") out = { ...out, photo: { ...out.photo, scale: 0.44 } };
    else out = { ...out, photo: { ...out.photo, placement: "none" } };
  } else if (preset === "caption" && m.orient === "wide") {
    // A banner has no height for a photo over a caption: a wide photo fills the right two thirds, the words stand in a narrow column at the left.
    // On the side split leaves free for the same mirroring (split's words are always left-aligned; a mirrored caption's are centred).
    out = { ...out, photo: { ...out.photo, placement: out.text.align === "center" ? "left" : "right", scale: 0.64 }, text: { ...out.text, anchor: out.text.align === "center" ? "bottom-right" : "bottom-left", align: "left" } };
  } else if (preset === "caption" && m.orient === "square" && !isEmpty(content.badge ?? null)) {
    // A square with an offer label too has no height for a photo over the words: the photo takes the wider right part, edge to edge,
    // and the words settle low in a narrow column at the left (split keeps them in the middle of half the page).
    out = { ...out, photo: { ...out.photo, placement: out.text.align === "center" ? "left" : "right", scale: 0.6 }, text: { ...out.text, anchor: out.text.align === "center" ? "bottom-right" : "bottom-left", align: "left" } };
  } else if (sideways && m.orient === "portrait" && out.photo.shape === "cutout") {
    // The product large across the lower part, the words above.
    out = { ...out, photo: { ...out.photo, placement: "bottom", scale: 0.6 }, text: { ...out.text, anchor: "top-left", align: "left" } };
  }
  return out;
}

function compose(layout: Composition, kind: FrameKind, ratio: Ratio, look: TemplateLook, content: TemplateContent): { built: Built; reasons: string[] } {
  const drawable = drawableLayout(layout, ratio, content);
  const frameLayout = kind === "content" || kind === "closing" ? calmVariant(drawable, kind) : drawable;
  const colors = kind === "closing" ? brandPage(look.colors) : look.colors;
  const ctx: Ctx = {
    layout: frameLayout,
    kind,
    m: metrics(ratio),
    look: { ...look, colors },
    colors,
    content,
  };
  const reasons: string[] = [];
  // The art director's photo size is kept where the words can give a little;
  // past that the photo gives way before the words shrink to their floor.
  // The photo shrinks (down to its presence) before the words leave their confident size,
  // and again before they go to their floor.
  const steps: [number, number][] = [
    [1, 0],
    [0.85, 0],
    [0.7, 0],
    [0.55, 0],
    [1, 1],
    [0.75, 1],
    [0.55, 1],
    [1, 2],
    [0.55, 2],
  ];
  // An ad layout sets the offer in its words (a label above the headline, or the poster's huge number), never on a corner of the page.
  const offerInWords = Boolean(frameLayout.preset) && !isEmpty(content.badge);
  const variants = [
    ...(offerInWords
      ? []
      : [
          { logoRow: false, eyebrow: false },
          { logoRow: true, eyebrow: false },
        ]),
    ...(isEmpty(content.badge)
      ? []
      : [
          { logoRow: false, eyebrow: true },
          { logoRow: true, eyebrow: true },
        ]),
  ];
  for (const [photoScale, level] of steps) {
    for (const { logoRow, eyebrow } of variants) {
      const built = attempt(ctx, { photoScale, level, logoRow, eyebrow });
      const how = `photo ${photoScale}, words level ${level}${logoRow ? ", logo row" : ""}${eyebrow ? ", offer above the words" : ""}`;
      // When it gave way, the last line says how it was drawn in the end.
      if (typeof built !== "string") return { built, reasons: reasons.length > 0 ? [...reasons, `drawn with ${how}`] : reasons };
      reasons.push(`${built} (${how})`);
    }
  }
  // A badge with no place off the page's split is left out (the offer is in the words) before a photo that
  // spans a side of the page is; an inset, corner or band photo would be small, so it goes to the poster as before.
  const spans = ["left", "right", "top", "bottom"].includes(frameLayout.photo.placement);
  if (!isEmpty(content.badge) && spans && reasons.some((reason) => reason.includes("off the page's split"))) {
    for (const [photoScale, level] of steps.filter(([scale]) => scale >= 0.7)) {
      for (const logoRow of [false, true]) {
        const unbadged = attempt({ ...ctx, content: { ...content, badge: null } }, { photoScale, level, logoRow, eyebrow: false });
        const how = `photo ${photoScale}, words level ${level}${logoRow ? ", logo row" : ""}, without its badge`;
        if (typeof unbadged !== "string") return { built: unbadged, reasons: [...reasons, `drawn with ${how}`] };
        reasons.push(`${unbadged} (${how})`);
      }
    }
  }
  // A size that cannot take a person's bigger logo takes the size before it (each "Bigger logo" is ×1.3),
  // down to the usual one, rather than lose its photo; so another click never draws a smaller logo.
  if ((look.logoScale ?? 1) > 1) {
    const previous = Math.max(1, Math.round(((look.logoScale ?? 1) / 1.3) * 1000) / 1000);
    const smaller = compose(layout, kind, ratio, { ...look, logoScale: previous }, content);
    if (!smaller.reasons.some((reason) => reason.includes("plain poster"))) {
      return { built: smaller.built, reasons: [...smaller.reasons, previous === 1 ? "drawn with the logo at its usual size" : `drawn with the logo at ×${previous}`] };
    }
  }
  // Nothing fitted (very long copy on a small canvas): a typographic poster always does.
  const poster: Ctx = { ...ctx, layout: { ...frameLayout, photo: { ...frameLayout.photo, placement: "none" }, text: { ...frameLayout.text, panel: "none" }, motif: { ...frameLayout.motif, kind: "none" } } };
  const plain = attempt(poster, { photoScale: 1, level: 2, logoRow: true, eyebrow: !isEmpty(content.badge) });
  if (typeof plain !== "string") return { built: plain, reasons: [...reasons, "drawn as a plain poster"] };
  const bare = attempt({ ...poster, content: { ...content, badge: null } }, { photoScale: 1, level: 2, logoRow: true, eyebrow: false });
  return { built: typeof bare !== "string" ? bare : { background: colors.background, layers: [] }, reasons: [...reasons, "drawn as a plain poster without its badge"] };
}
