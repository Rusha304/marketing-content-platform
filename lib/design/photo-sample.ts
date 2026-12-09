import type { SampleImage } from "@/lib/design/contrast";
import { coverCrop, focusPlace } from "@/lib/design/render";
import { RATIOS, type Scene } from "@/lib/design/scene";

/** A part of an image, each value a fraction from 0 to 1. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** An image's own pixel size, however the platform loaded it. */
export interface SizedImage {
  width: number;
  height: number;
  naturalWidth?: number;
  naturalHeight?: number;
}

function size(image: SizedImage) {
  return image.naturalWidth !== undefined && image.naturalHeight !== undefined
    ? { width: image.naturalWidth, height: image.naturalHeight }
    : { width: image.width, height: image.height };
}

/** Height over width of the scene's canvas, so a box's fractions can be compared as lengths. */
function aspect(scene: Scene) {
  const { width, height } = RATIOS[scene.ratio];
  return height / width;
}

/**
 * How the colour behind a text is judged, for its scrim: the average of the
 * part of the photo actually behind it (where a covering photo is cropped).
 * `average` reads the pixels, in the browser or on the server, so both pick
 * the same scrims.
 */
export function photoSampler<T extends SizedImage>(
  scene: Scene,
  photos: Record<string, T>,
  average: (image: T, crop?: Crop) => string | null,
): SampleImage {
  return (layer, area) => {
    const image = layer.assetId ? photos[layer.assetId] : undefined;
    if (!image) return null;
    const natural = size(image);
    if (layer.style.fit !== "cover") return average(image);
    // Where the layer's box sits in the photo, then where the text's box sits in that.
    const crop = coverCrop(natural, { width: layer.width, height: layer.height * aspect(scene) }, layer.style.focus, focusPlace(layer));
    const left = Math.max(area.x, layer.x);
    const top = Math.max(area.y, layer.y);
    const right = Math.min(area.x + area.width, layer.x + layer.width);
    const bottom = Math.min(area.y + area.height, layer.y + layer.height);
    if (right <= left || bottom <= top) return average(image);
    const fx = (value: number) => (crop.x + ((value - layer.x) / layer.width) * crop.width) / natural.width;
    const fy = (value: number) => (crop.y + ((value - layer.y) / layer.height) * crop.height) / natural.height;
    return average(image, { x: fx(left), y: fy(top), width: fx(right) - fx(left), height: fy(bottom) - fy(top) });
  };
}

/** The scene without image layers whose photo did not load: they draw nothing, so contrast is judged against what shows instead. */
export function withLoadedPhotos(scene: Scene, photos: Record<string, unknown>): Scene {
  return {
    ...scene,
    layers: scene.layers.map((layer) => (layer.type === "image" && layer.assetId && !photos[layer.assetId] ? { ...layer, assetId: null } : layer)),
  };
}
