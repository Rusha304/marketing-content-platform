import type { BrandColors, BrandFonts } from "@/lib/brand/defaults";
import { bestTextOn, contrastRatio, MIN_TEXT_CONTRAST } from "@/lib/design/color";
import type { FontKey } from "@/lib/design/fonts";
import { RATIOS, type ImageLayer, type Layer, type LogoLayer, type Ratio, type ShapeLayer, type SlotName, type TextLayer, type TextStyle } from "@/lib/design/scene";

/**
 * The building blocks every design is made of: boxes, text, shapes, the
 * button, badge, logo and photo. Designs live in `lib/design/designs/` and
 * are listed in `lib/design/templates.ts`.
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
  /**
   * The photo has a cutout (its plain background removed; assets.cutout_path),
   * linked under cutoutKey(photo): only then is a cutout layout drawn
   * free-standing, from that key. Every other layout draws the photo itself.
   */
  photoCutout?: boolean;
  /** The plain colour the photo was shot on (a studio backdrop), when known: a product shown whole fills its frame with it. */
  photoBackdrop?: string;
}

export interface TemplateLook {
  colors: BrandColors;
  fonts: BrandFonts;
  hasLogo: boolean;
  /** How much larger than its standard size the logo is drawn (DesignDoc.logoScale). */
  logoScale?: number;
}

export type Box = { x: number; y: number; width: number; height: number };
/** A box for text, with its starting and smallest font size as fractions of the canvas width. */
export type TextBox = Box & { size: number; minSize: number };
export type Align = TextStyle["align"];

export const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
export const text = (x: number, y: number, width: number, height: number, size: number, minSize: number): TextBox => ({
  x,
  y,
  width,
  height,
  size,
  minSize,
});
/** A box that is square in pixels at this ratio, for a round badge. */
export const disc = (ratio: Ratio, x: number, y: number, width: number, size: number, minSize: number): TextBox =>
  text(x, y, width, Math.round(((width * RATIOS[ratio].width) / RATIOS[ratio].height) * 1e4) / 1e4, size, minSize);

export const FULL = box(0, 0, 1, 1);
export const WHITE = "#ffffff";
export const BLACK = "#000000";
export const QUOTE_MARK = "“";

export const isEmpty = (value: string | null): value is null | "" => value === null || value.trim() === "";

/**
 * White or the kit's text colour, whichever reads better on `background`.
 * A mid-tone (a brick or orange accent) can leave both under 4.5:1; black
 * then steps in if it reads better, so a button label never needs a scrim.
 */
export function readable(background: string, colors: BrandColors): string {
  const pick = bestTextOn(background, [WHITE, colors.text]);
  return contrastRatio(pick, background) >= MIN_TEXT_CONTRAST ? pick : bestTextOn(background, [pick, BLACK]);
}

export interface TextLook {
  font: FontKey;
  weight: 400 | 700;
  color: string;
  lineHeight: number;
  align?: Align;
  verticalAlign?: TextStyle["verticalAlign"];
  maxLines?: number;
}

export function textLayer(id: string, slot: SlotName | null, spec: TextBox, value: string, look: TextLook): TextLayer {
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

export function headline(spec: TextBox, value: string, look: TemplateLook, color: string, options: Partial<TextLook> = {}): TextLayer | null {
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

export function copy(slot: "subhead" | "body", spec: TextBox, value: string, look: TemplateLook, color: string, options: Partial<TextLook> = {}): TextLayer | null {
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

export function shape(id: string, at: Box, fill: string, radius = 0): ShapeLayer {
  return { id, type: "shape", ...area(at), style: { fill, radius, opacity: 1 } };
}

/** Just the geometry of a box, without any text sizes. */
export function area({ x, y, width, height }: Box): Box {
  return { x, y, width, height };
}

/** A pill-shaped button with its label centred on it. */
export function button(spec: TextBox, value: string, look: TemplateLook): Layer[] {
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
export function badge(spec: TextBox, value: string | null, look: TemplateLook, round = false): Layer[] {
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

export function logo(at: Box, align: Align, look: TemplateLook): LogoLayer | null {
  return look.hasLogo ? { id: "logo", type: "logo", slot: "logo", ...at, style: { fit: "contain", align } } : null;
}

/**
 * The photo, or without one a block of brand colour in its place, so the
 * design never shows a hole. The block keeps the photo's id and slot, so
 * frame edits still find it and the editor can offer to fill it.
 */
export function photo(at: Box, assetId: string | null, blockFill: string): ImageLayer | ShapeLayer {
  if (isEmpty(assetId)) return { ...shape("photo", at, blockFill), slot: "photo" };
  return { id: "photo", type: "image", slot: "photo", ...at, assetId, style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } };
}

// Templates.

export type Built = { background: string; layers: (Layer | null)[] };
