import { Canvas, createCanvas, DOMMatrix, Image, loadImage, Path2D } from "@napi-rs/canvas";
import Konva from "konva";
import { averagePixels } from "@/lib/design/browser/image-tone";
import type { Measure } from "@/lib/design/fit";
import { konvaNode } from "@/lib/design/konva-node";
import { photoSampler, withLoadedPhotos, type Crop } from "@/lib/design/photo-sample";
import { nodeSpecs, prepareScene, type NodeSpec, type PreparedScene, type SceneImages } from "@/lib/design/render";
import type { Scene } from "@/lib/design/scene";
import { sceneFonts, type FamilyMap } from "@/lib/design/server/fonts";

/**
 * Draws a scene on the server, as the campaign page draws it: the same
 * scene, the same fitting and scrims (lib/design/render.ts), the same Konva
 * nodes (lib/design/konva-node.ts), and the brand fonts from the files the
 * browser loads (lib/design/server/fonts.ts). Konva draws through
 * @napi-rs/canvas, a prebuilt Skia that needs no system libraries.
 */

/** Photos and logo as the server loaded them. */
export interface ServerImages {
  photos: Record<string, Image>;
  logo: Image | null;
}

let backend = false;

/** Konva makes its canvases, images and paths with @napi-rs/canvas from now on (in this process). */
function drawWithNapiCanvas() {
  if (backend) return;
  const globals = globalThis as { DOMMatrix?: unknown; Path2D?: unknown };
  // Konva's own Node setups set these too; one a platform already has is kept.
  globals.DOMMatrix ??= DOMMatrix;
  globals.Path2D ??= Path2D;
  Konva.setCanvasBackend({
    name: "napi-rs-canvas",
    createCanvas: () => new Canvas(300, 300),
    createImage: () => new Image(),
    createPath2D: (path?: string) => new Path2D(path),
  });
  backend = true;
}

/** Loads image bytes (PNG, JPEG, WebP, GIF, SVG). Throws when they do not decode: a post drawn without its photo or logo is not the post. */
export async function decodeImage(bytes: Uint8Array): Promise<Image> {
  const image = await loadImage(Buffer.from(bytes));
  if (!(image.width > 0 && image.height > 0)) throw new Error("The image has no size");
  return image;
}

const SAMPLE = 16;

/** The average #rrggbb of the image, or of part of it, drawn small (as the browser's averageColor). */
function averageColor(image: Image, crop?: Crop): string | null {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!(width > 0 && height > 0)) return null;
  const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
  const left = clamp01(crop?.x ?? 0);
  const top = clamp01(crop?.y ?? 0);
  const sw = (clamp01((crop?.x ?? 0) + (crop?.width ?? 1)) - left) * width;
  const sh = (clamp01((crop?.y ?? 0) + (crop?.height ?? 1)) - top) * height;
  if (!(sw > 0 && sh > 0)) return null;
  const ctx = createCanvas(SAMPLE, SAMPLE).getContext("2d");
  ctx.drawImage(image, left * width, top * height, sw, sh, 0, 0, SAMPLE, SAMPLE);
  return averagePixels(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data);
}

/** Measures text with the canvas that draws it, in the scene's registered font slices. */
function serverMeasure(fonts: FamilyMap): Measure {
  const ctx = createCanvas(1, 1).getContext("2d");
  const widths = new Map<string, number>();
  return (text, font) => {
    const css = `${font.weight} ${font.size}px ${fonts(font.family, font.weight)}`;
    const key = `${css}\u0000${text}`;
    const known = widths.get(key);
    if (known !== undefined) return known;
    ctx.font = css;
    const width = ctx.measureText(text).width;
    widths.set(key, width);
    return width;
  };
}

/** Fits the scene's words and adds its scrims, measured with the server's fonts. */
export function prepareOnServer(scene: Scene, images: ServerImages): { prepared: PreparedScene; fonts: FamilyMap } {
  drawWithNapiCanvas();
  const fonts = sceneFonts(scene);
  const prepared = prepareScene(withLoadedPhotos(scene, images.photos), serverMeasure(fonts), photoSampler(scene, images.photos, averageColor));
  return { prepared, fonts };
}

export interface ServerRenderOptions {
  /** Pixels per scene unit: 1 is the review's size, 2 the export's. */
  pixelRatio?: number;
  type?: "jpeg" | "png";
  /** 0 to 1, as the browser's toBlob takes it. */
  quality?: number;
}

/** Draws the scene to image bytes. */
export async function renderOnServer(scene: Scene, images: ServerImages, options: ServerRenderOptions = {}): Promise<Buffer> {
  const { prepared, fonts } = prepareOnServer(scene, images);
  const drawn = nodeSpecs(prepared, images as unknown as SceneImages).map((spec): NodeSpec =>
    spec.kind === "text" ? { ...spec, attrs: { ...spec.attrs, fontFamily: fonts(spec.attrs.fontFamily, Number(spec.attrs.fontStyle)) } } : spec,
  );
  // No container: Konva draws off screen when there is no document.
  const stage = new Konva.Stage({ width: prepared.width, height: prepared.height } as Konva.ContainerConfig as never);
  try {
    const layer = new Konva.Layer({ listening: false });
    stage.add(layer);
    for (const spec of drawn) layer.add(konvaNode(spec));
    layer.draw();
    const canvas = stage.toCanvas({ pixelRatio: options.pixelRatio ?? 1 }) as unknown as Canvas;
    if (options.type === "png") return await canvas.encode("png");
    return await canvas.encode("jpeg", Math.round((options.quality ?? 0.9) * 100));
  } finally {
    stage.destroy();
  }
}
