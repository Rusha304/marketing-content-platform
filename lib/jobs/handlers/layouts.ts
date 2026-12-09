import {
  BACKGROUND_STYLES,
  compositionKey,
  lookKey,
  HEADLINE_STYLES,
  MOTIFS,
  PHOTO_PLACEMENTS,
  PHOTO_SHAPES,
  TEXT_ANCHORS,
  TEXT_PANELS,
  type Composition,
  type PhotoPlacement,
} from "@/lib/design/layout/schema";

/**
 * Keeping the layouts the art director composes apart: no two posts of a
 * campaign share one, and a post avoids the workspace's recent ones when it
 * can. A layout that repeats one is changed, in a fixed order, just enough to
 * make it its own, and only ever into one that can be drawn as chosen.
 */

/** What a post has to draw, which decides the layouts it can have. */
export interface LayoutMaterial {
  /** A photo (or the post's own illustration) to fill the photo's place. */
  photo: boolean;
  /** A generated background for the "generated" page style. */
  background: boolean;
}

/**
 * The key two posts must not share: the composition's key without the badge
 * and the button. Two posts that differ only in those still look alike (and a
 * post with no offer draws no badge at all), so they count as one layout and
 * one of them changes where it shows. Different keys here always mean
 * different compositionKeys.
 */
export function layoutKey(layout: Composition): string {
  return compositionKey({ ...layout, badge: "burst", cta: "pill" });
}

/** Placements along the page's edges, where a tilted photo would leave a sliver of page (lib/ai/pipeline.ts sanitizeLayout). */
const EDGE_PLACEMENTS = new Set<PhotoPlacement>(["full", "left", "right", "top", "bottom", "band"]);

/**
 * A variant as the art director's answers are kept: a full-bleed or absent
 * photo has no frame to show ("rect"), and only a photo inside the page tilts.
 * So two variants that would draw alike are one variant, with one key.
 */
function drawable(layout: Composition): Composition {
  const { placement } = layout.photo;
  const shape = placement === "full" || placement === "none" ? "rect" : layout.photo.shape;
  const tilt = EDGE_PLACEMENTS.has(placement) || placement === "none" ? 0 : layout.photo.tilt;
  if (shape === layout.photo.shape && tilt === layout.photo.tilt) return layout;
  return { ...layout, photo: { ...layout.photo, shape, tilt } };
}

/**
 * The layout as it will be drawn: a photo's place with nothing to fill it
 * becomes a typographic poster, and the generated page style with no
 * generated background becomes a gradient, so what is stored (and its key)
 * is what the post shows.
 */
export function fitLayout(layout: Composition, material: LayoutMaterial): Composition {
  const placement = material.photo ? layout.photo.placement : "none";
  const background = layout.background === "generated" && !material.background ? "gradient" : layout.background;
  if (placement === layout.photo.placement && background === layout.background) return drawable(layout);
  return drawable({ ...layout, photo: { ...layout.photo, placement }, background });
}

/** The most variants looked at before a layout is kept as it is: far more than a workspace's recent designs can take. */
const MAX_VARIANTS = 5_000;

const turn = <T>(list: readonly T[], from: T, by: number): T => (by === 0 ? from : list[(Math.max(0, list.indexOf(from)) + by) % list.length]!);

/**
 * The layout, then variants of it, each drawable with the post's material.
 * What changes first is what changes the look most: where the photo sits,
 * then where the words sit, the photo's frame, the page, the panel behind the
 * words, the headline's setting and the motif. A typographic poster stays one
 * (the art director chose it), and a photo is never dropped to make a variant.
 */
export function* layoutVariants(layout: Composition, material: LayoutMaterial): Generator<Composition> {
  const base = fitLayout(layout, material);
  const typographic = base.photo.placement === "none";
  // A product shown whole (an ad layout, or a contained photo) never goes full-bleed or into a band under words, nor out of its plain frame.
  const keepsProductWhole = Boolean(base.preset) || base.photo.fit === "contain";
  const placements = typographic
    ? [base.photo.placement]
    : PHOTO_PLACEMENTS.filter((placement) => placement !== "none" && !(keepsProductWhole && (placement === "full" || placement === "band")));
  const shapes = typographic ? [base.photo.shape] : keepsProductWhole ? PHOTO_SHAPES.filter((shape) => shape === "rect") : PHOTO_SHAPES;
  const backgrounds = material.background ? BACKGROUND_STYLES : BACKGROUND_STYLES.filter((style) => style !== "generated");
  const dimensions = [placements, TEXT_ANCHORS, shapes, backgrounds, TEXT_PANELS, HEADLINE_STYLES, MOTIFS] as const;
  const sizes = dimensions.map((list) => list.length);
  const total = Math.min(MAX_VARIANTS, sizes.reduce((product, size) => product * size, 1));
  const seen = new Set<string>();
  for (let n = 0; n < total; n++) {
    let rest = n;
    const step = sizes.map((size) => {
      const digit = rest % size;
      rest = Math.floor(rest / size);
      return digit;
    });
    const variant: Composition =
      n === 0
        ? base
        : drawable({
            ...base,
            photo: {
              ...base.photo,
              placement: turn(placements, base.photo.placement, step[0]!),
              shape: turn(shapes, base.photo.shape, step[2]!),
            },
            background: turn(backgrounds, base.background, step[3]!),
            text: {
              ...base.text,
              anchor: turn(TEXT_ANCHORS, base.text.anchor, step[1]!),
              panel: turn(TEXT_PANELS, base.text.panel, step[4]!),
              headline: turn(HEADLINE_STYLES, base.text.headline, step[5]!),
            },
            motif: { ...base.motif, kind: turn(MOTIFS, base.motif.kind, step[6]!) },
            seed: (base.seed + 97 * n) % 10_000,
          });
    // A frame on a full-bleed photo draws nothing, so some variants repeat one already given.
    const key = layoutKey(variant);
    if (seen.has(key)) continue;
    seen.add(key);
    yield variant;
  }
}

/** The most variants checked against the post's own words before the first unique one is taken as it is. */
const MAX_FIT_CHECKS = 120;

/**
 * The first variant of a layout whose look (lookKey) no other post of the
 * campaign has, whose words fit it without collapsing to a plain poster or
 * the smallest type (`fits`, when given) and, when one is left, that none of
 * the workspace's recent designs has either. `key` is the look, which the
 * campaign holds unique. `unique` is false only when every variant looked at
 * repeats a sibling's look.
 */
export function makeLayoutUnique(
  layout: Composition,
  material: LayoutMaterial,
  taken: { campaign: ReadonlySet<string>; recent?: ReadonlySet<string> },
  fits: (layout: Composition) => boolean = () => true,
): { layout: Composition; key: string; unique: boolean } {
  const recent = taken.recent ?? new Set<string>();
  let fresh: Composition | null = null;
  let fallback: Composition | null = null;
  let checks = 0;
  for (const variant of layoutVariants(layout, material)) {
    if (taken.campaign.has(lookKey(variant))) continue;
    const isRecent = recent.has(layoutKey(variant));
    // Words that would end in a plain poster or the smallest type make another variant worth trying.
    if (checks < MAX_FIT_CHECKS) {
      checks++;
      if (!fits(variant)) {
        if (isRecent) fallback ??= variant;
        else fresh ??= variant;
        continue;
      }
    }
    if (!isRecent) return { layout: variant, key: lookKey(variant), unique: true };
    fallback ??= variant;
  }
  const best = fresh ?? fallback;
  if (best) return { layout: best, key: lookKey(best), unique: true };
  const fitted = fitLayout(layout, material);
  return { layout: fitted, key: lookKey(fitted), unique: false };
}
