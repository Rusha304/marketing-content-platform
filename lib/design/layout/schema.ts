import { z } from "zod";

/**
 * A composition: the layout the AI art director designs for one post, in
 * place of a fixed template. Every value is from a fixed list or a bounded
 * number, so whatever a model answers can be built; the layout engine
 * (lib/design/layout/engine.ts) turns it into geometry for each size, keeps
 * text readable and whole, the logo clear, and the photo's subject in view.
 *
 * Together the choices give thousands of distinct layouts, so no two posts
 * need look alike: where the photo sits and in what shape, how the page is
 * coloured, where the words go and how the headline is set, the decoration,
 * the badge and the button.
 */

/** Where the photo (or the AI's illustration) sits. "none" makes a typographic poster. */
export const PHOTO_PLACEMENTS = ["full", "left", "right", "top", "bottom", "inset", "corner", "band", "none"] as const;
export type PhotoPlacement = (typeof PHOTO_PLACEMENTS)[number];

/**
 * The photo's frame. "cutout" draws a product photo whose plain background was
 * removed, whole and free-standing on the page (no frame, no box); a photo
 * without a cutout is drawn edge to edge instead (lib/design/layout/engine.ts).
 */
export const PHOTO_SHAPES = ["rect", "rounded", "circle", "arch", "blob", "slant", "polaroid", "ticket", "pill", "cutout"] as const;
export type PhotoShape = (typeof PHOTO_SHAPES)[number];

/** How the page behind everything is painted. */
export const BACKGROUND_STYLES = ["solid", "duo", "diagonal", "gradient", "spotlight", "frame", "band", "generated"] as const;
export type BackgroundStyle = (typeof BACKGROUND_STYLES)[number];

/** Where the block of words sits, on a 3×3 grid of the space the photo leaves. */
export const TEXT_ANCHORS = [
  "top-left",
  "top",
  "top-right",
  "middle-left",
  "center",
  "middle-right",
  "bottom-left",
  "bottom",
  "bottom-right",
] as const;
export type TextAnchor = (typeof TEXT_ANCHORS)[number];

/** What sits behind the words. */
export const TEXT_PANELS = ["none", "card", "band", "glass", "outline", "tab"] as const;
export type TextPanel = (typeof TEXT_PANELS)[number];

/** How the headline is set. */
export const HEADLINE_STYLES = ["bold", "huge", "caps", "outlined", "marker", "underline", "boxed", "quiet"] as const;
export type HeadlineStyle = (typeof HEADLINE_STYLES)[number];

/** How loud the words are: a lot of space, balanced, or filling the space. */
export const TEXT_SCALES = ["airy", "balanced", "bold"] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

/** A decorative motif the composition repeats. */
export const MOTIFS = ["none", "rings", "dots", "lines", "waves", "burst", "blobs", "grid", "confetti", "arc", "stripes", "sparkles"] as const;
export type Motif = (typeof MOTIFS)[number];

/** Where the motif gathers. */
export const MOTIF_PLACES = ["top-left", "top-right", "bottom-left", "bottom-right", "edges", "behind"] as const;
export type MotifPlace = (typeof MOTIF_PLACES)[number];

/** The offer badge, when the post has one. "number" sets the offer itself as the poster's huge type, above the headline. */
export const BADGE_STYLES = ["burst", "circle", "pill", "ribbon", "tag", "stamp", "number"] as const;
export type BadgeStyle = (typeof BADGE_STYLES)[number];

/** The call-to-action button. */
export const CTA_STYLES = ["pill", "outline", "underline", "block", "arrow", "tab"] as const;
export type CtaStyle = (typeof CTA_STYLES)[number];

/**
 * The designer-grade ad layouts the art director chooses from (see
 * lib/design/layout/presets.ts): each is a composition tuned like a real
 * brand ad, with one strong hero, a confident headline and the offer set in
 * the words, never stuck on the product.
 */
export const PRESETS = ["hero", "split", "poster", "cutout", "caption", "luxe", "statement"] as const;
export type Preset = (typeof PRESETS)[number];

const between = (min: number, max: number) => z.number().finite().min(min).max(max);

export const Composition = z.object({
  photo: z.object({
    placement: z.enum(PHOTO_PLACEMENTS),
    shape: z.enum(PHOTO_SHAPES),
    /** How much of its area the photo takes, 0.3 (small) to 1 (all of it). */
    scale: between(0.3, 1).default(0.7),
    /** Degrees, for a playful tilt; 0 for none. */
    tilt: between(-10, 10).default(0),
    /**
     * "contain": the photo is shown whole (a product shot is never cropped),
     * its frame filled with the photo's own backdrop colour. Absent: it fills its frame.
     */
    fit: z.enum(["contain"]).optional(),
  }),
  background: z.enum(BACKGROUND_STYLES),
  text: z.object({
    anchor: z.enum(TEXT_ANCHORS),
    align: z.enum(["left", "center", "right"]),
    panel: z.enum(TEXT_PANELS),
    headline: z.enum(HEADLINE_STYLES),
    scale: z.enum(TEXT_SCALES),
  }),
  motif: z.object({
    kind: z.enum(MOTIFS),
    place: z.enum(MOTIF_PLACES),
    /** How strongly it shows, 0.1 (a whisper) to 1. */
    intensity: between(0.1, 1).default(0.6),
  }),
  badge: z.enum(BADGE_STYLES),
  cta: z.enum(CTA_STYLES),
  /** Varies the small things (where a blob bends, how confetti falls) without changing the layout. */
  seed: z.number().int().min(0).max(9999).default(0),
  /** The ad layout this composition was made from; absent on layouts composed from free building blocks (older designs). */
  preset: z.enum(PRESETS).optional(),
});
export type Composition = z.infer<typeof Composition>;

/**
 * What makes two compositions look like the same layout: the photo's place
 * and shape, the page, where and how the words sit, the motif, badge and
 * button. The seed, tilt and exact sizes are left out: they vary a layout
 * without making it another one. Two posts with the same key look alike.
 */
export function compositionKey(layout: Composition): string {
  return [
    layout.photo.placement,
    layout.photo.placement === "none" ? "-" : layout.photo.shape,
    layout.background,
    layout.text.anchor,
    layout.text.panel,
    layout.text.headline,
    layout.motif.kind,
    layout.badge,
    layout.cta,
    // The arrangement drawn, not the ad layout's name: two presets that draw the same picture share a key.
    ...(layout.photo.fit ? [`fit-${layout.photo.fit}`] : []),
  ].join("/");
}

/** The parts of a composition, described for a prompt or a review. */
export function describeComposition(layout: Composition): string {
  const photo =
    layout.photo.placement === "none"
      ? "no photo (typographic)"
      : `photo ${layout.photo.placement} in a ${layout.photo.shape} frame${layout.photo.tilt ? `, tilted ${Math.round(layout.photo.tilt)}°` : ""}`;
  return [
    ...(layout.preset ? [`${layout.preset} ad layout`] : []),
    photo,
    `${layout.background} background`,
    `words ${layout.text.anchor}, ${layout.text.align}-aligned on ${layout.text.panel === "none" ? "no panel" : `a ${layout.text.panel}`}`,
    `${layout.text.headline} headline, ${layout.text.scale}`,
    layout.motif.kind === "none" ? "no motif" : `${layout.motif.kind} motif at ${layout.motif.place}`,
    `${layout.badge} badge`,
    `${layout.cta} button`,
  ].join("; ");
}

/** Placements that read as the same arrangement: a photo on the left or on the right is one look mirrored. */
const PLACEMENT_LOOK: Record<PhotoPlacement, string> = {
  full: "full",
  left: "side",
  right: "side",
  top: "stack",
  bottom: "stack",
  inset: "inset",
  corner: "inset",
  band: "band",
  none: "poster",
};

/** Frames that read alike at a glance. */
const SHAPE_LOOK: Record<PhotoShape, string> = {
  rect: "box",
  rounded: "box",
  circle: "round",
  blob: "round",
  pill: "round",
  cutout: "cutout",
  arch: "arch",
  slant: "cut",
  ticket: "cut",
  polaroid: "polaroid",
};

const BACKGROUND_LOOK: Record<BackgroundStyle, string> = {
  solid: "plain",
  gradient: "plain",
  spotlight: "plain",
  duo: "field",
  diagonal: "field",
  band: "field",
  frame: "frame",
  generated: "image",
};

const PANEL_LOOK: Record<TextPanel, string> = { none: "none", card: "card", glass: "card", band: "band", tab: "band", outline: "outline" };

const HEADLINE_LOOK: Record<HeadlineStyle, string> = {
  bold: "big",
  huge: "big",
  caps: "caps",
  outlined: "outlined",
  marker: "marked",
  boxed: "marked",
  underline: "plain",
  quiet: "plain",
};

function look(parts: { placement: PhotoPlacement; shape: PhotoShape; background: BackgroundStyle; panel: TextPanel; headline: HeadlineStyle }): string {
  const placement = PLACEMENT_LOOK[parts.placement];
  const shape = parts.placement === "none" || parts.placement === "full" ? "-" : SHAPE_LOOK[parts.shape];
  // From the arrangement drawn only (never a preset's name), so look-alikes are known as such.
  return [placement, shape, BACKGROUND_LOOK[parts.background], PANEL_LOOK[parts.panel], HEADLINE_LOOK[parts.headline]].join("/");
}

/**
 * What a post looks like at a glance: the arrangement (a photo at the side,
 * stacked, inset, full, a band, or a poster with none), the frame family, the
 * page family, what holds the words and how the headline is set. Two posts of
 * a campaign must not share it: differing only in the badge, the button, the
 * motif, the words' corner or mirrored left for right still reads as a repeat.
 */
export function lookKey(layout: Composition): string {
  return look({
    placement: layout.photo.placement,
    shape: layout.photo.shape,
    background: layout.background,
    panel: layout.text.panel,
    headline: layout.text.headline,
  });
}

/** The look of a composition known only by its key (compositionKey's format), or null for a key it cannot read. */
export function lookOfKey(key: string): string | null {
  // Keys stored with a preset's name or a fit after the cta read the same: only the arrangement counts.
  const [placement, shape, background, , panel, headline] = key.split("/");
  const known = <T extends string>(list: readonly T[], value: string | undefined): value is T => value !== undefined && (list as readonly string[]).includes(value);
  if (!known(PHOTO_PLACEMENTS, placement) || !known(BACKGROUND_STYLES, background) || !known(TEXT_PANELS, panel) || !known(HEADLINE_STYLES, headline)) return null;
  return look({ placement, shape: known(PHOTO_SHAPES, shape) ? shape : "rect", background, panel, headline });
}
