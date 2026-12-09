/**
 * How a photo's cutout (assets.cutout_path: the photo with its plain
 * background removed, a transparent PNG trimmed to the product) is named
 * among a design's images. The photo itself stays under its asset id, so
 * every design that draws it as a photo draws exactly what it drew before;
 * its cutout sits beside it under `cutoutKey(id)`. A design that wants the
 * cutout draws an image layer whose assetId is `cutoutKey(photo)`; the links
 * for it are signed with the photo's (lib/design/queries.ts imageLinks, and
 * the approved version's export), and `photoCutouts` in the design inputs
 * says which photos have one.
 */

import type { Scene } from "@/lib/design/scene";

const SUFFIX = ":cutout";

/** The key a photo's cutout is drawn under. */
export function cutoutKey(assetId: string): string {
  return `${assetId}${SUFFIX}`;
}

/** The photo a cutout key belongs to, or null when the key is a photo's own. */
export function cutoutOf(key: string): string | null {
  return key.endsWith(SUFFIX) ? key.slice(0, -SUFFIX.length) : null;
}

/** The photos among a design's image links that have a cutout, by asset id (the design inputs' `photoCutouts`). */
export function cutoutsIn(links: Record<string, unknown>): Record<string, true> {
  return Object.fromEntries(Object.keys(links).flatMap((key) => (cutoutOf(key) ? [[cutoutOf(key)!, true] as const] : [])));
}

/**
 * The links a graphic loads: the given images (its photo, its background)
 * and any cutout its scene draws, so a cutout is fetched only when drawn.
 */
export function drawnImageUrls<T>(photoUrls: Record<string, T>, ids: (string | null | undefined)[], scene: Pick<Scene, "layers">): Record<string, T> {
  const cutouts = scene.layers.flatMap((layer) => (layer.type === "image" && layer.assetId && cutoutOf(layer.assetId) ? [layer.assetId] : []));
  return Object.fromEntries([...ids, ...cutouts].flatMap((id) => (id && photoUrls[id] ? [[id, photoUrls[id]] as const] : [])));
}
