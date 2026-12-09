import { zipSync } from "fflate";
import Konva from "konva";
import { averageColor } from "@/lib/design/browser/image-tone";
import { loadSceneFonts } from "@/lib/design/browser/fonts";
import { canvasMeasure } from "@/lib/design/browser/measure";
import type { SampleImage } from "@/lib/design/contrast";
import { coverCrop, EXPORT_PIXEL_RATIO, focusPlace, nodeSpecs, prepareScene, type NodeSpec, type PreparedScene, type SceneImages } from "@/lib/design/render";
import { RATIOS, type Scene } from "@/lib/design/scene";

/** Loads an image the canvas may export: storage links allow any origin. */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The image could not be loaded"));
    image.src = url;
  });
}

function size(image: HTMLImageElement | ImageBitmap) {
  return "naturalWidth" in image ? { width: image.naturalWidth, height: image.naturalHeight } : { width: image.width, height: image.height };
}

/**
 * Loads the fonts a scene draws, then fits its text and adds scrims where
 * contrast needs them, judging each text against the part of the photo that is
 * actually behind it.
 */
export async function prepareInBrowser(scene: Scene, images: SceneImages): Promise<PreparedScene> {
  await loadSceneFonts(scene);
  // A photo that did not load draws nothing; contrast is judged against what shows instead.
  const drawn: Scene = {
    ...scene,
    layers: scene.layers.map((layer) =>
      layer.type === "image" && layer.assetId && !images.photos[layer.assetId] ? { ...layer, assetId: null } : layer,
    ),
  };
  const sample: SampleImage = (layer, area) => {
    const image = layer.assetId ? images.photos[layer.assetId] : undefined;
    if (!image) return null;
    const natural = size(image);
    if (layer.style.fit !== "cover") return averageColor(image);
    // Where the layer's box sits in the photo, then where the text's box sits in that.
    const crop = coverCrop(natural, { width: layer.width, height: layer.height * aspect(scene) }, layer.style.focus, focusPlace(layer));
    const left = Math.max(area.x, layer.x);
    const top = Math.max(area.y, layer.y);
    const right = Math.min(area.x + area.width, layer.x + layer.width);
    const bottom = Math.min(area.y + area.height, layer.y + layer.height);
    if (right <= left || bottom <= top) return averageColor(image);
    const fx = (value: number) => (crop.x + ((value - layer.x) / layer.width) * crop.width) / natural.width;
    const fy = (value: number) => (crop.y + ((value - layer.y) / layer.height) * crop.height) / natural.height;
    return averageColor(image, { x: fx(left), y: fy(top), width: fx(right) - fx(left), height: fy(bottom) - fy(top) });
  };
  return prepareScene(drawn, canvasMeasure(), sample);
}

/** Height over width of the scene's canvas, so a box's fractions can be compared as lengths. */
function aspect(scene: Scene) {
  const { width, height } = RATIOS[scene.ratio];
  return height / width;
}

/** A Konva node for a spec; the editor's view draws the same specs through react-konva (see `SpecNode`). */
export function konvaNode(spec: NodeSpec): Konva.Shape {
  switch (spec.kind) {
    case "rect":
      return new Konva.Rect({ id: spec.id, ...spec.attrs });
    case "ellipse":
      return new Konva.Ellipse({ id: spec.id, ...spec.attrs });
    case "star":
      return new Konva.Star({ id: spec.id, ...spec.attrs });
    case "ring":
      return new Konva.Ring({ id: spec.id, ...spec.attrs });
    case "blob":
      return new Konva.Line({ id: spec.id, ...spec.attrs });
    case "pattern":
    case "clipped":
      return new Konva.Shape({ id: spec.id, ...spec.attrs });
    case "image":
      return new Konva.Image({ id: spec.id, ...spec.attrs });
    case "text":
      return new Konva.Text({ id: spec.id, ...spec.attrs });
  }
}

export interface ExportOptions {
  /** JPEG suits every channel (Instagram takes nothing else) and keeps files small. */
  type?: "image/jpeg" | "image/png";
  quality?: number;
  /** Pixels per scene unit: the export's own by default; a review preview needs only half the size. */
  pixelRatio?: number;
}

/** Draws a prepared scene off screen at the channel's pixel size. */
export async function renderBlob(prepared: PreparedScene, images: SceneImages, options: ExportOptions = {}): Promise<Blob> {
  const container = document.createElement("div");
  const stage = new Konva.Stage({ container, width: prepared.width, height: prepared.height });
  try {
    const layer = new Konva.Layer({ listening: false });
    stage.add(layer);
    for (const spec of nodeSpecs(prepared, images)) layer.add(konvaNode(spec));
    layer.draw();
    return await stage.toBlob({
      pixelRatio: options.pixelRatio ?? EXPORT_PIXEL_RATIO,
      mimeType: options.type ?? "image/jpeg",
      quality: options.quality ?? 0.9,
    });
  } finally {
    stage.destroy();
  }
}

/** One zip of exported files; JPEGs are already compressed, so they are stored as they are. */
export async function zipFiles(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const file of files) entries[file.name] = [new Uint8Array(await file.blob.arrayBuffer()), { level: 0 }];
  return new Blob([zipSync(entries)], { type: "application/zip" });
}

/** Saves a file through the browser's download. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the link goes.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
