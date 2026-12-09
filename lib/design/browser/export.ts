import { zipSync } from "fflate";
import Konva from "konva";
import { averageColor } from "@/lib/design/browser/image-tone";
import { loadSceneFonts } from "@/lib/design/browser/fonts";
import { canvasMeasure } from "@/lib/design/browser/measure";
import { konvaNode } from "@/lib/design/konva-node";
import { photoSampler, withLoadedPhotos } from "@/lib/design/photo-sample";
import { EXPORT_PIXEL_RATIO, nodeSpecs, prepareScene, type PreparedScene, type SceneImages } from "@/lib/design/render";
import type { Scene } from "@/lib/design/scene";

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

/**
 * Loads the fonts a scene draws, then fits its text and adds scrims where
 * contrast needs them, judging each text against the part of the photo that is
 * actually behind it.
 */
export async function prepareInBrowser(scene: Scene, images: SceneImages): Promise<PreparedScene> {
  await loadSceneFonts(scene);
  return prepareScene(withLoadedPhotos(scene, images.photos), canvasMeasure(), photoSampler(scene, images.photos, averageColor));
}

export { konvaNode };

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
