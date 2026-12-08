import type { FontKey } from "@/lib/design/fonts";

/**
 * A design is a layered scene that the editor shows and the browser exports.
 * Positions and sizes are fractions of the canvas, so one scene works at any
 * pixel size; font sizes are fractions of the canvas width.
 */

export const RATIOS = {
  "1:1": { width: 1, height: 1 },
  "4:5": { width: 4, height: 5 },
  "1.91:1": { width: 1.91, height: 1 },
  "9:16": { width: 9, height: 16 },
} as const;

export type Ratio = keyof typeof RATIOS;
export const RATIO_KEYS = Object.keys(RATIOS) as Ratio[];

/** Where post copy and brand assets go. `body` is a carousel slide's text. */
export type SlotName = "headline" | "subhead" | "body" | "cta" | "photo" | "logo" | "badge";

interface LayerBase {
  /** Stable within a template, so per-ratio edits find their layer again. */
  id: string;
  /** Left edge, from 0 to 1. */
  x: number;
  /** Top edge, from 0 to 1. */
  y: number;
  width: number;
  height: number;
  slot?: SlotName;
}

/**
 * Shapes beyond the rectangle. "ellipse" fills its box; "burst" is a starburst
 * sticker; "ring" is an outlined circle; "dots", "lines" and "grid" are
 * patterns tiled over the box; "blob" is a soft organic shape.
 */
export const SHAPE_KINDS = ["rect", "ellipse", "burst", "ring", "dots", "lines", "grid", "blob"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/**
 * Outlines a photo or a shape can be cut to, beyond the rounded rectangle.
 * Kept apart from `SHAPE_KINDS`, which the AI's extra shapes choose from, so
 * those choices stay as they were. "arch" rounds one end; "slant" cuts one
 * side on a diagonal; "ticket" notches the middle of two opposite sides;
 * "wave" is a wavy ribbon; "sparkle" a four-pointed star; "arc" a half ring
 * standing on one side.
 */
export const CLIP_KINDS = ["ellipse", "arch", "blob", "slant", "ticket", "wave", "sparkle", "arc"] as const;
export type ClipKind = (typeof CLIP_KINDS)[number];

export interface Clip {
  kind: ClipKind;
  /**
   * Which way it faces: the side an arch's round end, a slant's cut or a
   * ticket's notches are on, the side an arc stands on, or (left/right) a
   * wave that runs down rather than across. Top for an arch, right for a
   * slant, left and right for a ticket, bottom for an arc if absent.
   */
  side?: "left" | "right" | "top" | "bottom";
  /** How deep the cut, notch, ribbon or ring is, as a share of the box (0 to 1). */
  depth?: number;
  /** A blob's or a wave's shape: the same seed always draws the same outline. */
  seed?: number;
}

/** A colour stop: `at` from 0 to 1 along the gradient. */
export interface GradientStop {
  at: number;
  /** A #rrggbb colour. */
  color: string;
  /** 1 if absent. */
  opacity?: number;
}

/**
 * A linear gradient runs across the layer's box at `angle` degrees (0 is left
 * to right, 90 top to bottom). A radial one spreads from `center` (fractions
 * of the box) out to `radius` (a fraction of the box's longer side).
 */
export interface Gradient {
  type: "linear" | "radial";
  angle?: number;
  center?: { x: number; y: number };
  radius?: number;
  stops: GradientStop[];
}

export interface TextStyle {
  font: FontKey;
  weight: 400 | 700;
  /** The size to start from, as a fraction of the canvas width. */
  size: number;
  /** Fitting shrinks the text down to this size before it truncates; a fraction of the canvas width. */
  minSize: number;
  color: string;
  align: "left" | "center" | "right";
  verticalAlign: "top" | "middle" | "bottom";
  lineHeight: number;
  /** At most this many lines, if set. */
  maxLines?: number;
  /** Extra space between characters, as a fraction of the font size (0.08 is airy caps). */
  letterSpacing?: number;
  /** Drawn in capitals (applied before fitting, so the fit measures what is drawn). */
  uppercase?: boolean;
  /** Draws only the letters' outline, in `color`, this thick as a fraction of the font size. */
  outline?: number;
  /** Degrees clockwise about the box's centre. Fitting and safe-area checks use the unrotated box. */
  rotation?: number;
  /** A soft drop shadow, for text over photos. */
  shadow?: { color: string; opacity: number; blur: number };
}

export interface TextLayer extends LayerBase {
  type: "text";
  text: string;
  style: TextStyle;
}

export interface ShapeLayer extends LayerBase {
  type: "shape";
  style: {
    /**
     * The solid colour. With `gradient` set the renderer ignores it and
     * contrast checks read every stop instead (the one text reads worst on),
     * so designs set it to the darkest stop: the one colour a swatch or a
     * one-colour summary of the shape should show.
     */
    fill: string;
    /** Corner radius as a fraction of the shorter side; 0.5 makes a pill or circle. Rectangles only. */
    radius: number;
    opacity: number;
    /** What is drawn in the box. Absent means "rect". */
    kind?: ShapeKind;
    /** Replaces `fill` when set. */
    gradient?: Gradient;
    /** An outline, this thick as a fraction of the canvas width. */
    stroke?: { color: string; width: number };
    /** Degrees clockwise about the box's centre. */
    rotation?: number;
    /** A burst's number of points (8 to 40). */
    points?: number;
    /** A burst's inner radius, or a ring's thickness, as a share of the outer radius (0 to 1). */
    depth?: number;
    /** A pattern's spacing as a fraction of the canvas width; its dots or lines are a fifth of that. */
    spacing?: number;
    /** How it mixes with what is below; "normal" if absent. */
    blend?: "normal" | "multiply" | "screen" | "overlay" | "soft-light";
    /** A blob's shape: the same seed always draws the same blob. */
    seed?: number;
    /** Draws this outline, filled and outlined as above, in place of `kind`. */
    clip?: Clip;
  };
  /** Set on a scrim added behind text for contrast. */
  scrimFor?: string;
}

export interface ImageLayer extends LayerBase {
  type: "image";
  /** Null draws nothing (a template with no photo, or a photo that was deleted). */
  assetId: string | null;
  style: {
    fit: "cover" | "contain";
    /** The point to keep in view when cropping, from 0 to 1 on each axis. */
    focus: { x: number; y: number };
    /** Corner radius as a fraction of the shorter side; 0.5 makes a circle. */
    radius?: number;
    /** Degrees clockwise about the box's centre. */
    rotation?: number;
    /** Shows the photo only inside this outline (in place of `radius`). */
    clip?: Clip;
  };
}

export interface LogoLayer extends LayerBase {
  type: "logo";
  style: { fit: "contain"; align: "left" | "center" | "right" };
}

export type Layer = TextLayer | ShapeLayer | ImageLayer | LogoLayer;

export interface Scene {
  ratio: Ratio;
  /** A #rrggbb colour. */
  background: string;
  /** Drawn in order: later layers sit on top. */
  layers: Layer[];
  /** The post's BCP 47 tag, so Han characters take the face of the post's script (Japanese or Chinese). */
  language?: string;
}
