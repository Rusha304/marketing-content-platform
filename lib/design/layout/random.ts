import {
  BACKGROUND_STYLES,
  BADGE_STYLES,
  CTA_STYLES,
  HEADLINE_STYLES,
  MOTIF_PLACES,
  MOTIFS,
  PHOTO_PLACEMENTS,
  PHOTO_SHAPES,
  TEXT_ANCHORS,
  TEXT_PANELS,
  TEXT_SCALES,
  type Composition,
} from "@/lib/design/layout/schema";

/**
 * Seeded random compositions, for the design gallery and the layout tests:
 * the same seed always gives the same composition, so a tile or a failing
 * case can be found again. Not used to design real posts; the art director
 * chooses those.
 */

/** A small seeded generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = Math.floor(seed) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, list: readonly T[]): T {
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))]!;
}

const tenth = (value: number) => Math.round(value * 10) / 10;

/** One composition from every list, with a photo unless `photo` is false. */
export function randomComposition(seed: number, options: { photo?: boolean } = {}): Composition {
  const random = seededRandom(seed * 7919 + 17);
  const placements = options.photo === false ? (["none"] as const) : PHOTO_PLACEMENTS;
  return {
    photo: {
      placement: pick(random, placements),
      // Free building blocks only: a cutout needs a photo with its background removed, the huge number is an ad layout's.
      shape: pick(random, PHOTO_SHAPES.filter((shape) => shape !== "cutout")),
      scale: tenth(0.3 + random() * 0.7),
      // Most posts sit straight; a third get a small tilt.
      tilt: random() < 0.34 ? Math.round((random() * 2 - 1) * 8) : 0,
    },
    background: pick(random, BACKGROUND_STYLES),
    text: {
      anchor: pick(random, TEXT_ANCHORS),
      align: pick(random, ["left", "center", "right"] as const),
      panel: pick(random, TEXT_PANELS),
      headline: pick(random, HEADLINE_STYLES),
      scale: pick(random, TEXT_SCALES),
    },
    motif: { kind: pick(random, MOTIFS), place: pick(random, MOTIF_PLACES), intensity: tenth(0.2 + random() * 0.8) },
    badge: pick(random, BADGE_STYLES.filter((style) => style !== "number")),
    cta: pick(random, CTA_STYLES),
    seed: Math.floor(random() * 10_000),
  };
}
