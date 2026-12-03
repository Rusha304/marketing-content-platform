import { IMAGE_SIZES } from "@/lib/channels/specs";
import { withScrims, type SampleImage } from "@/lib/design/contrast";
import { fitText, type FitResult, type Measure } from "@/lib/design/fit";
import { fontStack, fontWeight } from "@/lib/design/fonts";
import type { ImageLayer, Layer, LogoLayer, Ratio, Scene, TextLayer } from "@/lib/design/scene";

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
  /** Text layers that did not fit even at their smallest size and were cut short. */
  truncated: string[];
}

/** Adds contrast scrims and fits every text layer. */
export function prepareScene(scene: Scene, measure: Measure, sample?: SampleImage): PreparedScene {
  const { width, height } = baseSize(scene.ratio);
  const withContrast = withScrims(scene, sample);
  const text: Record<string, FitResult> = {};
  for (const layer of withContrast.layers) {
    if (layer.type !== "text") continue;
    text[layer.id] = fitText(
      layer.text,
      { width: layer.width * width, height: layer.height * height },
      {
        family: fontStack(layer.style.font, layer.text, scene.language),
        weight: fontWeight(layer.style.font, layer.style.weight, layer.text, scene.language),
        size: layer.style.size * width,
        minSize: Math.min(layer.style.minSize, layer.style.size) * width,
        lineHeight: layer.style.lineHeight,
        maxLines: layer.style.maxLines,
      },
      measure,
    );
  }
  const truncated = Object.entries(text)
    .filter(([, fit]) => fit.truncated)
    .map(([id]) => id);
  return { scene: hugText(withContrast, text, measure, width, height), width, height, text, truncated };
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
    const widest = Math.min(text.width * width, Math.max(...fit.lines.map((line) => measure(line, font))));
    const boxX = text.x * width;
    const boxW = text.width * width;
    const left = text.style.align === "left" ? boxX : text.style.align === "right" ? boxX + boxW - widest : boxX + (boxW - widest) / 2;
    const free = Math.max(0, text.height * height - fit.height);
    const top = text.y * height + (text.style.verticalAlign === "middle" ? free / 2 : text.style.verticalAlign === "bottom" ? free : 0);
    const pad = SCRIM_PADDING * width;
    const x0 = Math.max(0, left - pad);
    const y0 = Math.max(0, top - pad);
    const x1 = Math.min(width, left + widest + pad);
    const y1 = Math.min(height, top + fit.height + pad);
    return { ...layer, x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height };
  });
  return { ...scene, layers };
}

/** Konva attributes for one drawn node, in base-size pixels. */
export type NodeSpec =
  | { kind: "rect"; id: string; attrs: RectAttrs }
  | { kind: "image"; id: string; attrs: ImageAttrs }
  | { kind: "text"; id: string; attrs: TextAttrs };

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface RectAttrs extends Box {
  fill: string;
  cornerRadius: number;
  opacity: number;
}
interface ImageAttrs extends Box {
  image: CanvasImageSource;
  crop?: { x: number; y: number; width: number; height: number };
}
interface TextAttrs {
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

/** The part of the photo that fills the box without stretching, kept around the focus point. */
export function coverCrop(
  image: { width: number; height: number },
  target: { width: number; height: number },
  focus: { x: number; y: number },
): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(target.width / image.width, target.height / image.height);
  const width = target.width / scale;
  const height = target.height / scale;
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  return {
    x: clamp(focus.x * image.width - width / 2, image.width - width),
    y: clamp(focus.y * image.height - height / 2, image.height - height),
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

function imageSpec(layer: ImageLayer | LogoLayer, image: HTMLImageElement | ImageBitmap, area: Box): NodeSpec {
  const natural = naturalSize(image);
  if (layer.type === "image" && layer.style.fit === "cover") {
    return { kind: "image", id: layer.id, attrs: { ...area, image, crop: coverCrop(natural, area, layer.style.focus) } };
  }
  const align = layer.type === "logo" ? layer.style.align : "center";
  return { kind: "image", id: layer.id, attrs: { ...containBox(natural, area, align), image } };
}

function textSpec(layer: TextLayer, fit: FitResult, area: Box, language?: string): NodeSpec {
  const free = Math.max(0, area.height - fit.height);
  const offset = layer.style.verticalAlign === "middle" ? free / 2 : layer.style.verticalAlign === "bottom" ? free : 0;
  return {
    kind: "text",
    id: layer.id,
    attrs: {
      x: area.x,
      y: area.y + offset,
      // No height: Konva would drop a last line that rounding puts a hair outside it.
      width: area.width,
      text: fit.lines.join("\n"),
      fontFamily: fontStack(layer.style.font, layer.text, language),
      fontStyle: String(fontWeight(layer.style.font, layer.style.weight, layer.text, language)),
      fontSize: fit.size,
      lineHeight: layer.style.lineHeight,
      fill: layer.style.color,
      align: layer.style.align,
      // The lines are already broken; Konva must not break them again.
      wrap: "none",
    },
  };
}

/** What to draw, bottom first: the background, then each layer that has something to show. */
export function nodeSpecs(prepared: PreparedScene, images: SceneImages): NodeSpec[] {
  const { scene, width, height } = prepared;
  const specs: NodeSpec[] = [
    // Not a layer id a template can use (those have no underscore), so it never clashes.
    { kind: "rect", id: CANVAS_ID, attrs: { x: 0, y: 0, width, height, fill: scene.background, cornerRadius: 0, opacity: 1 } },
  ];
  for (const layer of scene.layers) {
    const area = box(layer, width, height);
    switch (layer.type) {
      case "shape":
        specs.push({
          kind: "rect",
          id: layer.id,
          attrs: {
            ...area,
            fill: layer.style.fill,
            opacity: layer.style.opacity,
            cornerRadius: layer.style.radius * Math.min(area.width, area.height),
          },
        });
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
        if (fit && fit.lines.length > 0) specs.push(textSpec(layer, fit, area, prepared.scene.language));
        break;
      }
    }
  }
  return specs;
}
