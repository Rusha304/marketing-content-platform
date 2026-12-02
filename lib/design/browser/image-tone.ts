/**
 * The average colour of an image, or of part of it, for picking a scrim
 * behind text on a photo. Drawn small, so it is cheap to run on every change.
 */

/** A part of the image, each value a fraction from 0 to 1. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SIZE = 16;

/** The source's own pixel size; an <img> element's width is its layout size, not the image's. */
function sourceSize(image: CanvasImageSource): { width: number; height: number } {
  if ("naturalWidth" in image) return { width: image.naturalWidth, height: image.naturalHeight };
  if ("videoWidth" in image) return { width: image.videoWidth, height: image.videoHeight };
  if ("displayWidth" in image) return { width: image.displayWidth, height: image.displayHeight };
  const { width, height } = image;
  // Canvases and ImageBitmaps give numbers; an SVG <image> gives animated lengths.
  if (typeof width === "number" && typeof height === "number") return { width, height };
  if (typeof width === "object" && typeof height === "object") {
    return { width: width.baseVal.value, height: height.baseVal.value };
  }
  return { width: 0, height: 0 };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Averages RGBA pixels into #rrggbb, weighting by alpha; null when every pixel is transparent. */
export function averagePixels(data: ArrayLike<number>): string | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let weight = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0;
    if (alpha === 0) continue;
    r += (data[i] ?? 0) * alpha;
    g += (data[i + 1] ?? 0) * alpha;
    b += (data[i + 2] ?? 0) * alpha;
    weight += alpha;
  }
  if (weight === 0) return null;
  const hex = (sum: number) => Math.round(sum / weight).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function smallContext(): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(SIZE, SIZE).getContext("2d", { willReadFrequently: true });
  }
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  return canvas.getContext("2d", { willReadFrequently: true });
}

/**
 * The average #rrggbb of the image, or of `crop` within it. Null when the
 * image has no size yet, the canvas is tainted by a cross-origin image, or
 * anything else fails.
 */
export function averageColor(image: CanvasImageSource, crop?: Crop): string | null {
  try {
    const { width, height } = sourceSize(image);
    if (!(width > 0 && height > 0)) return null;
    const left = clamp01(crop?.x ?? 0);
    const top = clamp01(crop?.y ?? 0);
    const sw = (clamp01((crop?.x ?? 0) + (crop?.width ?? 1)) - left) * width;
    const sh = (clamp01((crop?.y ?? 0) + (crop?.height ?? 1)) - top) * height;
    if (!(sw > 0 && sh > 0)) return null;
    const ctx = smallContext();
    if (!ctx) return null;
    ctx.drawImage(image, left * width, top * height, sw, sh, 0, 0, SIZE, SIZE);
    // Throws a SecurityError when the canvas is tainted.
    return averagePixels(ctx.getImageData(0, 0, SIZE, SIZE).data);
  } catch {
    return null;
  }
}
