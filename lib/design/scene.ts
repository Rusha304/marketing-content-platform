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

export type SlotName = "headline" | "subhead" | "cta" | "photo" | "logo" | "badge";

interface LayerBase {
  id: string;
  /** Left edge, from 0 to 1. */
  x: number;
  /** Top edge, from 0 to 1. */
  y: number;
  width: number;
  height: number;
  slot?: SlotName;
}

export interface TextLayer extends LayerBase {
  type: "text";
  text: string;
  style: {
    font: FontKey;
    weight: 400 | 700;
    /** A fraction of the canvas width. */
    size: number;
    color: string;
    align: "left" | "center" | "right";
    lineHeight: number;
  };
}

export interface ShapeLayer extends LayerBase {
  type: "shape";
  style: {
    fill: string;
    /** Corner radius as a fraction of the shorter side; 0.5 makes a pill or circle. */
    radius: number;
    opacity: number;
  };
}

export interface ImageLayer extends LayerBase {
  type: "image";
  assetId: string | null;
  style: { fit: "cover" | "contain" };
}

export interface LogoLayer extends LayerBase {
  type: "logo";
  style: { fit: "contain" };
}

export type Layer = TextLayer | ShapeLayer | ImageLayer | LogoLayer;

export interface Scene {
  ratio: Ratio;
  /** A #rrggbb colour. */
  background: string;
  /** Drawn in order: later layers sit on top. */
  layers: Layer[];
}
