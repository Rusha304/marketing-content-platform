import type { BrandColors, BrandFonts } from "@/lib/brand/defaults";
import type { TemplateKey } from "@/lib/campaigns/model";
import { bestTextOn } from "@/lib/design/color";
import type { FontKey } from "@/lib/design/fonts";
import { RATIOS, type ImageLayer, type Layer, type LogoLayer, type Ratio, type Scene, type ShapeLayer, type SlotName, type TextLayer, type TextStyle } from "@/lib/design/scene";

/**
 * The built-in designs. Each is laid out by hand for every ratio, so a wide
 * banner and a tall story are each composed for their shape rather than
 * stretched. Text boxes keep a 5% margin from the edges, never overlap, and
 * can hold at least one line at their starting size; fitting shrinks text
 * towards `minSize` and then truncates.
 */

/** Which frame of a post is drawn: a single image, or one slide of a carousel. */
export type FrameKind = "single" | "cover" | "content" | "closing";

/** The words and photo for one frame. An empty string leaves that slot out. */
export interface TemplateContent {
  headline: string;
  subhead: string;
  body: string;
  cta: string;
  badge: string | null;
  /** Asset id, or null for no photo. */
  photo: string | null;
}

export interface TemplateLook {
  colors: BrandColors;
  fonts: BrandFonts;
  hasLogo: boolean;
}

type Box = { x: number; y: number; width: number; height: number };
/** A box for text, with its starting and smallest font size as fractions of the canvas width. */
type TextBox = Box & { size: number; minSize: number };
type Align = TextStyle["align"];

const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const text = (x: number, y: number, width: number, height: number, size: number, minSize: number): TextBox => ({
  x,
  y,
  width,
  height,
  size,
  minSize,
});
/** A box that is square in pixels at this ratio, for a round badge. */
const disc = (ratio: Ratio, x: number, y: number, width: number, size: number, minSize: number): TextBox =>
  text(x, y, width, Math.round(((width * RATIOS[ratio].width) / RATIOS[ratio].height) * 1e4) / 1e4, size, minSize);

const FULL = box(0, 0, 1, 1);
const WHITE = "#ffffff";
const QUOTE_MARK = "“";

// Layouts, per ratio. Landscape (1.91:1) is short, so its text runs in a
// column beside or below; 9:16 keeps text out of the top and bottom tenth,
// where stories put their own controls.

interface OverlayLayout {
  logo: Box;
  badge: TextBox;
  headline: TextBox;
  subhead: TextBox;
  cta: TextBox;
}

const PHOTO_OVERLAY: Record<Ratio, OverlayLayout> = {
  "1:1": {
    logo: box(0.07, 0.07, 0.22, 0.09),
    badge: text(0.67, 0.07, 0.26, 0.09, 0.034, 0.024),
    headline: text(0.07, 0.4, 0.86, 0.27, 0.075, 0.045),
    subhead: text(0.07, 0.69, 0.8, 0.1, 0.034, 0.024),
    cta: text(0.07, 0.82, 0.36, 0.09, 0.034, 0.024),
  },
  "4:5": {
    logo: box(0.07, 0.056, 0.24, 0.07),
    badge: text(0.65, 0.056, 0.28, 0.072, 0.036, 0.024),
    headline: text(0.07, 0.44, 0.86, 0.24, 0.08, 0.045),
    subhead: text(0.07, 0.7, 0.8, 0.1, 0.036, 0.024),
    cta: text(0.07, 0.83, 0.38, 0.075, 0.036, 0.024),
  },
  "1.91:1": {
    logo: box(0.05, 0.08, 0.14, 0.12),
    badge: text(0.77, 0.08, 0.18, 0.13, 0.022, 0.02),
    headline: text(0.05, 0.3, 0.62, 0.33, 0.05, 0.034),
    subhead: text(0.05, 0.65, 0.58, 0.11, 0.022, 0.02),
    cta: text(0.05, 0.79, 0.2, 0.13, 0.022, 0.02),
  },
  "9:16": {
    logo: box(0.08, 0.1, 0.3, 0.05),
    badge: text(0.6, 0.1, 0.32, 0.05, 0.04, 0.026),
    headline: text(0.08, 0.46, 0.84, 0.2, 0.1, 0.055),
    subhead: text(0.08, 0.675, 0.84, 0.07, 0.045, 0.03),
    cta: text(0.08, 0.78, 0.5, 0.055, 0.045, 0.03),
  },
};

interface SplitLayout {
  photo: Box;
  logo: Box;
  logoAlign: Align;
  badge: TextBox;
  rule: Box;
  headline: TextBox;
  subhead: TextBox;
  cta: TextBox;
}

// Side by side where the canvas is wide enough, stacked where it is tall.
const SPLIT: Record<Ratio, SplitLayout> = {
  "1:1": {
    photo: box(0, 0, 0.48, 1),
    logo: box(0.54, 0.07, 0.2, 0.08),
    logoAlign: "left",
    badge: text(0.07, 0.07, 0.3, 0.08, 0.032, 0.024),
    rule: box(0.54, 0.3, 0.08, 0.012),
    headline: text(0.54, 0.33, 0.39, 0.3, 0.055, 0.04),
    subhead: text(0.54, 0.65, 0.39, 0.14, 0.03, 0.024),
    cta: text(0.54, 0.82, 0.32, 0.09, 0.03, 0.024),
  },
  "4:5": {
    photo: box(0, 0, 1, 0.5),
    logo: box(0.65, 0.86, 0.28, 0.07),
    logoAlign: "right",
    badge: text(0.07, 0.056, 0.28, 0.07, 0.034, 0.024),
    rule: box(0.07, 0.55, 0.1, 0.008),
    headline: text(0.07, 0.575, 0.86, 0.18, 0.07, 0.045),
    subhead: text(0.07, 0.765, 0.86, 0.075, 0.034, 0.024),
    cta: text(0.07, 0.86, 0.36, 0.07, 0.034, 0.024),
  },
  "1.91:1": {
    photo: box(0, 0, 0.46, 1),
    logo: box(0.5, 0.08, 0.14, 0.12),
    logoAlign: "left",
    badge: text(0.05, 0.08, 0.16, 0.12, 0.021, 0.02),
    rule: box(0.5, 0.27, 0.05, 0.016),
    headline: text(0.5, 0.3, 0.45, 0.32, 0.04, 0.034),
    subhead: text(0.5, 0.64, 0.45, 0.12, 0.021, 0.02),
    cta: text(0.5, 0.79, 0.2, 0.13, 0.021, 0.02),
  },
  "9:16": {
    photo: box(0, 0, 1, 0.5),
    logo: box(0.62, 0.83, 0.3, 0.05),
    logoAlign: "right",
    badge: text(0.08, 0.1, 0.34, 0.05, 0.04, 0.026),
    rule: box(0.08, 0.55, 0.12, 0.006),
    headline: text(0.08, 0.57, 0.84, 0.16, 0.085, 0.05),
    subhead: text(0.08, 0.745, 0.84, 0.065, 0.042, 0.028),
    cta: text(0.08, 0.83, 0.5, 0.05, 0.042, 0.028),
  },
};

interface AnnouncementLayout {
  logo: Box;
  badge: TextBox;
  rule: Box;
  headline: TextBox;
  subhead: TextBox;
  cta: TextBox;
}

const ANNOUNCEMENT: Record<Ratio, AnnouncementLayout> = {
  "1:1": {
    logo: box(0.07, 0.07, 0.22, 0.09),
    badge: text(0.67, 0.07, 0.26, 0.09, 0.034, 0.024),
    rule: box(0.07, 0.27, 0.1, 0.014),
    headline: text(0.07, 0.3, 0.86, 0.34, 0.095, 0.05),
    subhead: text(0.07, 0.67, 0.8, 0.1, 0.036, 0.024),
    cta: text(0.07, 0.82, 0.36, 0.09, 0.034, 0.024),
  },
  "4:5": {
    logo: box(0.07, 0.056, 0.24, 0.07),
    badge: text(0.65, 0.056, 0.28, 0.072, 0.036, 0.024),
    rule: box(0.07, 0.26, 0.1, 0.011),
    headline: text(0.07, 0.285, 0.86, 0.33, 0.1, 0.05),
    subhead: text(0.07, 0.64, 0.8, 0.1, 0.038, 0.024),
    cta: text(0.07, 0.83, 0.38, 0.075, 0.036, 0.024),
  },
  "1.91:1": {
    logo: box(0.05, 0.08, 0.14, 0.12),
    badge: text(0.77, 0.08, 0.18, 0.13, 0.022, 0.02),
    rule: box(0.05, 0.23, 0.05, 0.02),
    headline: text(0.05, 0.27, 0.64, 0.37, 0.055, 0.034),
    subhead: text(0.05, 0.67, 0.6, 0.11, 0.022, 0.02),
    // The button sits at the far right, where a wide banner has room.
    cta: text(0.74, 0.79, 0.21, 0.13, 0.022, 0.02),
  },
  "9:16": {
    logo: box(0.08, 0.1, 0.3, 0.05),
    badge: text(0.6, 0.1, 0.32, 0.05, 0.04, 0.026),
    rule: box(0.08, 0.3, 0.12, 0.006),
    headline: text(0.08, 0.32, 0.84, 0.3, 0.11, 0.055),
    subhead: text(0.08, 0.64, 0.84, 0.09, 0.045, 0.028),
    cta: text(0.08, 0.77, 0.52, 0.055, 0.045, 0.028),
  },
};

interface OfferLayout {
  logo: Box;
  logoAlign: Align;
  /** The round badge; its text sits in the middle of it. */
  badge: TextBox;
  headline: TextBox;
  subhead: TextBox;
  cta: TextBox;
  align: Align;
}

const OFFER_BADGE: Record<Ratio, OfferLayout> = {
  "1:1": {
    logo: box(0.07, 0.07, 0.22, 0.09),
    logoAlign: "left",
    badge: disc("1:1", 0.57, 0.07, 0.36, 0.07, 0.03),
    headline: text(0.07, 0.45, 0.86, 0.25, 0.085, 0.045),
    subhead: text(0.07, 0.72, 0.8, 0.09, 0.034, 0.024),
    cta: text(0.07, 0.83, 0.36, 0.09, 0.034, 0.024),
    align: "left",
  },
  "4:5": {
    logo: box(0.07, 0.056, 0.24, 0.07),
    logoAlign: "left",
    badge: disc("4:5", 0.57, 0.056, 0.36, 0.07, 0.03),
    headline: text(0.07, 0.4, 0.86, 0.27, 0.09, 0.045),
    subhead: text(0.07, 0.69, 0.8, 0.09, 0.036, 0.024),
    cta: text(0.07, 0.83, 0.38, 0.075, 0.036, 0.024),
    align: "left",
  },
  "1.91:1": {
    logo: box(0.05, 0.08, 0.14, 0.12),
    logoAlign: "left",
    badge: disc("1.91:1", 0.69, 0.2708, 0.24, 0.04, 0.022),
    headline: text(0.05, 0.26, 0.58, 0.38, 0.052, 0.034),
    subhead: text(0.05, 0.67, 0.56, 0.11, 0.022, 0.02),
    cta: text(0.05, 0.8, 0.2, 0.12, 0.022, 0.02),
    align: "left",
  },
  "9:16": {
    logo: box(0.35, 0.1, 0.3, 0.05),
    logoAlign: "center",
    badge: disc("9:16", 0.27, 0.18, 0.46, 0.08, 0.04),
    headline: text(0.08, 0.47, 0.84, 0.19, 0.095, 0.055),
    subhead: text(0.08, 0.675, 0.84, 0.07, 0.045, 0.028),
    cta: text(0.25, 0.78, 0.5, 0.055, 0.045, 0.028),
    align: "center",
  },
};

interface QuoteLayout {
  logo: Box;
  logoAlign: Align;
  mark: TextBox;
  headline: TextBox;
  subhead: TextBox;
  cta: TextBox;
  maxLines: number;
}

const QUOTE: Record<Ratio, QuoteLayout> = {
  "1:1": {
    logo: box(0.71, 0.83, 0.22, 0.09),
    logoAlign: "right",
    mark: text(0.07, 0.07, 0.2, 0.21, 0.2, 0.12),
    headline: text(0.07, 0.3, 0.86, 0.37, 0.075, 0.045),
    subhead: text(0.07, 0.7, 0.6, 0.08, 0.034, 0.024),
    cta: text(0.07, 0.83, 0.36, 0.09, 0.034, 0.024),
    maxLines: 4,
  },
  "4:5": {
    logo: box(0.69, 0.83, 0.24, 0.075),
    logoAlign: "right",
    mark: text(0.07, 0.056, 0.2, 0.2, 0.2, 0.12),
    headline: text(0.07, 0.27, 0.86, 0.38, 0.08, 0.045),
    subhead: text(0.07, 0.68, 0.6, 0.07, 0.036, 0.024),
    cta: text(0.07, 0.83, 0.38, 0.075, 0.036, 0.024),
    maxLines: 4,
  },
  "1.91:1": {
    logo: box(0.79, 0.79, 0.16, 0.13),
    logoAlign: "right",
    // The mark stands in its own narrow column to the left of the quote.
    mark: text(0.05, 0.1, 0.1, 0.36, 0.12, 0.07),
    headline: text(0.17, 0.1, 0.78, 0.5, 0.05, 0.034),
    subhead: text(0.17, 0.63, 0.5, 0.11, 0.022, 0.02),
    cta: text(0.17, 0.79, 0.2, 0.13, 0.022, 0.02),
    maxLines: 4,
  },
  "9:16": {
    logo: box(0.08, 0.1, 0.3, 0.05),
    logoAlign: "left",
    mark: text(0.08, 0.2, 0.25, 0.14, 0.24, 0.14),
    headline: text(0.08, 0.36, 0.84, 0.3, 0.085, 0.05),
    subhead: text(0.08, 0.68, 0.84, 0.05, 0.045, 0.028),
    cta: text(0.08, 0.78, 0.5, 0.055, 0.045, 0.028),
    maxLines: 5,
  },
};

interface CoverLayout {
  photo: Box;
  panel: Box;
  logo: Box;
  badge: TextBox;
  headline: TextBox;
  subhead: TextBox;
}

const COVER: Record<Ratio, CoverLayout> = {
  "1:1": {
    photo: box(0, 0, 1, 0.6),
    panel: box(0, 0.6, 1, 0.4),
    logo: box(0.07, 0.07, 0.22, 0.09),
    badge: text(0.67, 0.07, 0.26, 0.09, 0.034, 0.024),
    headline: text(0.07, 0.64, 0.86, 0.2, 0.075, 0.045),
    subhead: text(0.07, 0.85, 0.86, 0.08, 0.032, 0.024),
  },
  "4:5": {
    photo: box(0, 0, 1, 0.6),
    panel: box(0, 0.6, 1, 0.4),
    logo: box(0.07, 0.056, 0.24, 0.07),
    badge: text(0.65, 0.056, 0.28, 0.072, 0.036, 0.024),
    headline: text(0.07, 0.64, 0.86, 0.2, 0.08, 0.045),
    subhead: text(0.07, 0.855, 0.86, 0.08, 0.034, 0.024),
  },
  "1.91:1": {
    photo: box(0, 0, 0.5, 1),
    panel: box(0.5, 0, 0.5, 1),
    logo: box(0.55, 0.08, 0.14, 0.12),
    badge: text(0.05, 0.08, 0.18, 0.13, 0.022, 0.02),
    headline: text(0.55, 0.26, 0.4, 0.42, 0.045, 0.034),
    subhead: text(0.55, 0.71, 0.4, 0.2, 0.021, 0.02),
  },
  "9:16": {
    photo: box(0, 0, 1, 0.58),
    panel: box(0, 0.58, 1, 0.42),
    logo: box(0.08, 0.1, 0.3, 0.05),
    badge: text(0.6, 0.1, 0.32, 0.05, 0.04, 0.026),
    headline: text(0.08, 0.62, 0.84, 0.18, 0.09, 0.055),
    subhead: text(0.08, 0.815, 0.84, 0.07, 0.042, 0.028),
  },
};

interface ContentLayout {
  rule: Box;
  headline: TextBox;
  body: TextBox;
}

const CONTENT: Record<Ratio, ContentLayout> = {
  "1:1": {
    rule: box(0.07, 0.1, 0.1, 0.014),
    headline: text(0.07, 0.14, 0.86, 0.24, 0.07, 0.045),
    body: text(0.07, 0.42, 0.86, 0.44, 0.04, 0.026),
  },
  "4:5": {
    rule: box(0.07, 0.08, 0.1, 0.011),
    headline: text(0.07, 0.11, 0.86, 0.22, 0.075, 0.045),
    body: text(0.07, 0.37, 0.86, 0.52, 0.042, 0.026),
  },
  "1.91:1": {
    // Headline and body side by side: a wide slide has little height.
    rule: box(0.05, 0.12, 0.05, 0.02),
    headline: text(0.05, 0.17, 0.36, 0.66, 0.042, 0.034),
    body: text(0.46, 0.17, 0.49, 0.66, 0.022, 0.02),
  },
  "9:16": {
    rule: box(0.08, 0.2, 0.12, 0.006),
    headline: text(0.08, 0.22, 0.84, 0.18, 0.085, 0.05),
    body: text(0.08, 0.43, 0.84, 0.4, 0.048, 0.03),
  },
};

interface ClosingLayout {
  logo: Box;
  headline: TextBox;
  body: TextBox;
  cta: TextBox;
  align: Align;
}

const CLOSING: Record<Ratio, ClosingLayout> = {
  "1:1": {
    logo: box(0.39, 0.07, 0.22, 0.09),
    headline: text(0.07, 0.24, 0.86, 0.3, 0.08, 0.045),
    body: text(0.1, 0.56, 0.8, 0.14, 0.036, 0.024),
    cta: text(0.27, 0.75, 0.46, 0.1, 0.04, 0.026),
    align: "center",
  },
  "4:5": {
    logo: box(0.38, 0.07, 0.24, 0.07),
    headline: text(0.07, 0.24, 0.86, 0.28, 0.085, 0.045),
    body: text(0.1, 0.55, 0.8, 0.14, 0.038, 0.024),
    cta: text(0.26, 0.75, 0.48, 0.08, 0.04, 0.026),
    align: "center",
  },
  "1.91:1": {
    logo: box(0.05, 0.08, 0.14, 0.12),
    headline: text(0.05, 0.26, 0.58, 0.4, 0.05, 0.034),
    body: text(0.05, 0.69, 0.58, 0.22, 0.022, 0.02),
    cta: text(0.7, 0.43, 0.25, 0.15, 0.026, 0.02),
    align: "left",
  },
  "9:16": {
    logo: box(0.35, 0.12, 0.3, 0.05),
    headline: text(0.08, 0.3, 0.84, 0.22, 0.095, 0.055),
    body: text(0.1, 0.54, 0.8, 0.12, 0.045, 0.028),
    cta: text(0.2, 0.72, 0.6, 0.06, 0.045, 0.028),
    align: "center",
  },
};

// Layer builders. Each returns null (or nothing) when its slot is empty, so
// templates list their layers in drawing order without conditionals.

const isEmpty = (value: string | null): value is null | "" => value === null || value.trim() === "";

function readable(background: string, colors: BrandColors): string {
  return bestTextOn(background, [WHITE, colors.text]);
}

interface TextLook {
  font: FontKey;
  weight: 400 | 700;
  color: string;
  lineHeight: number;
  align?: Align;
  verticalAlign?: TextStyle["verticalAlign"];
  maxLines?: number;
}

function textLayer(id: string, slot: SlotName | null, spec: TextBox, value: string, look: TextLook): TextLayer {
  const { size, minSize, ...geometry } = spec;
  return {
    id,
    type: "text",
    ...(slot ? { slot } : {}),
    ...geometry,
    text: value,
    style: {
      font: look.font,
      weight: look.weight,
      size,
      minSize,
      color: look.color,
      align: look.align ?? "left",
      verticalAlign: look.verticalAlign ?? "top",
      lineHeight: look.lineHeight,
      ...(look.maxLines ? { maxLines: look.maxLines } : {}),
    },
  };
}

function headline(spec: TextBox, value: string, look: TemplateLook, color: string, options: Partial<TextLook> = {}): TextLayer | null {
  if (isEmpty(value)) return null;
  return textLayer("headline", "headline", spec, value, {
    font: look.fonts.heading,
    weight: 700,
    color,
    lineHeight: 1.1,
    maxLines: 3,
    ...options,
  });
}

function copy(slot: "subhead" | "body", spec: TextBox, value: string, look: TemplateLook, color: string, options: Partial<TextLook> = {}): TextLayer | null {
  if (isEmpty(value)) return null;
  return textLayer(slot, slot, spec, value, {
    font: look.fonts.body,
    weight: 400,
    color,
    lineHeight: slot === "body" ? 1.4 : 1.3,
    ...(slot === "subhead" ? { maxLines: 2 } : {}),
    ...options,
  });
}

function shape(id: string, at: Box, fill: string, radius = 0): ShapeLayer {
  return { id, type: "shape", ...area(at), style: { fill, radius, opacity: 1 } };
}

/** Just the geometry of a box, without any text sizes. */
function area({ x, y, width, height }: Box): Box {
  return { x, y, width, height };
}

/** A pill-shaped button with its label centred on it. */
function button(spec: TextBox, value: string, look: TemplateLook): Layer[] {
  if (isEmpty(value)) return [];
  const fill = look.colors.accent;
  const inset = spec.width * 0.12;
  return [
    shape("cta-button", area(spec), fill, 0.5),
    textLayer("cta", "cta", { ...spec, x: spec.x + inset, width: spec.width - 2 * inset }, value, {
      font: look.fonts.body,
      weight: 700,
      color: readable(fill, look.colors),
      lineHeight: 1.1,
      align: "center",
      verticalAlign: "middle",
      maxLines: 1,
    }),
  ];
}

/** A badge: a pill in a corner, or (round) the centrepiece of the offer design. */
function badge(spec: TextBox, value: string | null, look: TemplateLook, round = false): Layer[] {
  if (isEmpty(value)) return [];
  const fill = look.colors.accent;
  // Text inside a circle keeps to its middle; in a pill it keeps off the round ends.
  const insetX = spec.width * (round ? 0.15 : 0.1);
  const insetY = round ? spec.height * 0.15 : 0;
  const inner = { ...spec, x: spec.x + insetX, y: spec.y + insetY, width: spec.width - 2 * insetX, height: spec.height - 2 * insetY };
  return [
    shape("badge-shape", area(spec), fill, 0.5),
    textLayer("badge", "badge", inner, value, {
      font: look.fonts.body,
      weight: 700,
      color: readable(fill, look.colors),
      lineHeight: round ? 1.05 : 1.1,
      align: "center",
      verticalAlign: "middle",
      maxLines: round ? 2 : 1,
    }),
  ];
}

function logo(at: Box, align: Align, look: TemplateLook): LogoLayer | null {
  return look.hasLogo ? { id: "logo", type: "logo", slot: "logo", ...at, style: { fit: "contain", align } } : null;
}

/**
 * The photo, or without one a block of brand colour in its place, so the
 * design never shows a hole. The block keeps the photo's id and slot, so
 * frame edits still find it and the editor can offer to fill it.
 */
function photo(at: Box, assetId: string | null, blockFill: string): ImageLayer | ShapeLayer {
  if (isEmpty(assetId)) return { ...shape("photo", at, blockFill), slot: "photo" };
  return { id: "photo", type: "image", slot: "photo", ...at, assetId, style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } };
}

// Templates.

type Built = { background: string; layers: (Layer | null)[] };

function photoOverlay(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = PHOTO_OVERLAY[ratio];
  const { colors } = look;
  // White reads on a photo (a scrim is added if it does not); a block of colour picks its own.
  const onPhoto = isEmpty(content.photo) ? readable(colors.primary, colors) : WHITE;
  return {
    background: colors.background,
    layers: [
      photo(FULL, content.photo, colors.primary),
      logo(l.logo, "left", look),
      ...badge(l.badge, content.badge, look),
      headline(l.headline, content.headline, look, onPhoto),
      copy("subhead", l.subhead, content.subhead, look, onPhoto),
      ...button(l.cta, content.cta, look),
    ],
  };
}

function split(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = SPLIT[ratio];
  const { colors } = look;
  const ink = readable(colors.background, colors);
  return {
    background: colors.background,
    layers: [
      photo(l.photo, content.photo, colors.primary),
      shape("rule", l.rule, colors.accent),
      logo(l.logo, l.logoAlign, look),
      ...badge(l.badge, content.badge, look),
      headline(l.headline, content.headline, look, ink, { maxLines: 4 }),
      copy("subhead", l.subhead, content.subhead, look, ink, { maxLines: 3 }),
      ...button(l.cta, content.cta, look),
    ],
  };
}

function announcement(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = ANNOUNCEMENT[ratio];
  const { colors } = look;
  const ink = readable(colors.primary, colors);
  return {
    background: colors.primary,
    layers: [
      shape("background", FULL, colors.primary),
      shape("rule", l.rule, colors.accent),
      logo(l.logo, "left", look),
      ...badge(l.badge, content.badge, look),
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.08, maxLines: 4 }),
      copy("subhead", l.subhead, content.subhead, look, ink),
      ...button(l.cta, content.cta, look),
    ],
  };
}

function offerBadge(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = OFFER_BADGE[ratio];
  const { colors } = look;
  const ink = readable(colors.primary, colors);
  return {
    background: colors.primary,
    layers: [
      shape("background", FULL, colors.primary),
      logo(l.logo, l.logoAlign, look),
      ...badge(l.badge, content.badge, look, true),
      headline(l.headline, content.headline, look, ink, { align: l.align, lineHeight: 1.08 }),
      copy("subhead", l.subhead, content.subhead, look, ink, { align: l.align }),
      ...button(l.cta, content.cta, look),
    ],
  };
}

function quote(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = QUOTE[ratio];
  const { colors } = look;
  const ink = readable(colors.background, colors);
  return {
    background: colors.background,
    layers: [
      shape("background", FULL, colors.background),
      // The mark is its own layer, so typed quote text never has to carry it.
      isEmpty(content.headline)
        ? null
        : textLayer("quote-mark", null, l.mark, QUOTE_MARK, {
            font: look.fonts.body,
            weight: 700,
            color: colors.accent,
            lineHeight: 1,
            maxLines: 1,
          }),
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.2, maxLines: l.maxLines }),
      copy("subhead", l.subhead, content.subhead, look, ink, { maxLines: 1 }),
      logo(l.logo, l.logoAlign, look),
      ...button(l.cta, content.cta, look),
    ],
  };
}

function cover(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = COVER[ratio];
  const { colors } = look;
  const ink = readable(colors.primary, colors);
  return {
    background: colors.background,
    layers: [
      // Secondary, so a cover with no photo still shows two blocks rather than one.
      photo(l.photo, content.photo, colors.secondary),
      shape("panel", l.panel, colors.primary),
      logo(l.logo, "left", look),
      ...badge(l.badge, content.badge, look),
      headline(l.headline, content.headline, look, ink, { maxLines: ratio === "1.91:1" ? 4 : 3 }),
      copy("subhead", l.subhead, content.subhead, look, ink, { maxLines: ratio === "1.91:1" ? 3 : 2 }),
    ],
  };
}

function contentSlide(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = CONTENT[ratio];
  const { colors } = look;
  const ink = readable(colors.background, colors);
  return {
    background: colors.background,
    layers: [
      shape("background", FULL, colors.background),
      shape("rule", l.rule, colors.accent),
      headline(l.headline, content.headline, look, ink, { maxLines: ratio === "1.91:1" ? 6 : 3 }),
      copy("body", l.body, content.body, look, ink),
    ],
  };
}

function closing(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = CLOSING[ratio];
  const { colors } = look;
  const ink = readable(colors.primary, colors);
  return {
    background: colors.primary,
    layers: [
      shape("background", FULL, colors.primary),
      logo(l.logo, l.align, look),
      headline(l.headline, content.headline, look, ink, { align: l.align }),
      copy("body", l.body, content.body, look, ink, { align: l.align, lineHeight: 1.35 }),
      ...button(l.cta, content.cta, look),
    ],
  };
}

type Design = (ratio: Ratio, look: TemplateLook, content: TemplateContent) => Built;

const SINGLE: Record<Exclude<TemplateKey, "carousel">, Design> = {
  "photo-overlay": photoOverlay,
  split,
  announcement,
  "offer-badge": offerBadge,
  quote,
};

const SLIDES: Record<Exclude<FrameKind, "single">, Design> = { cover, content: contentSlide, closing };

/**
 * One frame of a design. A carousel's slides always use the carousel set,
 * the only design with more than one slide; a single image chosen as
 * "carousel" is drawn as an announcement.
 */
export function buildScene(template: TemplateKey, kind: FrameKind, ratio: Ratio, look: TemplateLook, content: TemplateContent): Scene {
  const design = kind === "single" ? SINGLE[template === "carousel" ? "announcement" : template] : SLIDES[kind];
  const built = design(ratio, look, content);
  return { ratio, background: built.background, layers: built.layers.filter((layer): layer is Layer => layer !== null) };
}
