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
}

export interface TextLayer extends LayerBase {
  type: "text";
  text: string;
  style: TextStyle;
}

export interface ShapeLayer extends LayerBase {
  type: "shape";
  style: {
    fill: string;
    /** Corner radius as a fraction of the shorter side; 0.5 makes a pill or circle. */
    radius: number;
    opacity: number;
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
