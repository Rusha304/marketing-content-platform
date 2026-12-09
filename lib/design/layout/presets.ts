import type { ColorMode } from "@/lib/design/art-schema";
import { Composition, type BadgeStyle, type Preset } from "@/lib/design/layout/schema";

/**
 * The ad layouts the art director chooses from: compositions tuned the way a
 * brand's own social ads are made, rather than free combinations of parts
 * (which gave "a photo in a rounded card floating on a plain page, a badge
 * stuck on it"). Every one has one strong hero, a confident headline in the
 * brand's heading font over a quieter subline in its body font, a solid
 * button, margins from the engine's one safe area, and the offer set in the
 * words (a label above the headline, or the poster's huge number), so a
 * badge never covers the product.
 *
 * - hero: a full-bleed photo, the words low on a feathered scrim;
 * - split: the photo edge to edge down one side, the words on a field of brand colour;
 * - poster: the offer number huge as the hero, the photo (if any) a strip below;
 * - cutout: the product cut out of its background, large and free-standing on brand colour;
 * - caption: a lifestyle photo over the top, the words in a band of brand colour below (never a product: the crop would cut it);
 * - luxe: minimal luxury, a framed page, the photo to one side and quiet centred capitals;
 * - statement: no photo, a big headline on brand colour (awareness, news, a quote).
 */

export interface PresetNeeds {
  /** A photo or an illustration fills the picture. */
  picture: boolean;
  /** The chosen photo has a cutout (its plain background removed). */
  cutout: boolean;
  /** The post has an offer to show. */
  offer: boolean;
  /** The photo is a product shot (the vision model's role): words over it would cover the product. */
  product?: boolean;
}

/** Whether a preset can be drawn as meant with what the post has. */
export function presetFits(preset: Preset, needs: PresetNeeds): boolean {
  switch (preset) {
    case "cutout":
      return needs.picture && needs.cutout;
    case "poster":
      return needs.offer;
    case "statement":
      return true;
    case "hero":
    case "caption":
      // Words over a full-bleed photo, or a wide crop over a caption: fine for a scene, never for a product (it would be covered or cut).
      return needs.picture && needs.product !== true;
    default:
      return needs.picture;
  }
}

/** Colour modes that make each layout look as meant: the words' field is the brand's colour, or a calm pale page for luxe. */
export const PRESET_MODES: Record<Preset, ColorMode[]> = {
  hero: ["dark", "brand"],
  split: ["brand", "dark", "tint"],
  poster: ["brand", "dark"],
  cutout: ["brand", "tint", "dark"],
  caption: ["brand", "dark"],
  luxe: ["light", "tint"],
  statement: ["brand", "dark"],
};

/** The closest fixed template, kept as the fallback a person can switch to. */
export const PRESET_TEMPLATE = {
  hero: "photo-overlay",
  split: "split",
  poster: "offer-poster",
  cutout: "spotlight",
  caption: "split",
  luxe: "editorial",
  statement: "announcement",
} as const satisfies Record<Preset, string>;

/**
 * The preset as a composition. `mirror` swaps left and right (variety between
 * campaigns);
 * `headlineLength` keeps huge type to short headlines.
 */
export function presetComposition(
  preset: Preset,
  options: { mirror?: boolean; seed?: number; offer?: boolean; picture?: boolean; headlineLength?: number; product?: boolean } = {},
): Composition {
  // A product photo is shown whole, its frame filled with its own backdrop (engine.ts productParts).
  const whole = options.product === true ? ({ fit: "contain" } as const) : {};
  const mirror = options.mirror === true;
  const side = (value: "left" | "right") => (mirror ? (value === "left" ? "right" : "left") : value);
  const short = (options.headlineLength ?? 0) <= 28;
  const badge: BadgeStyle = "pill";
  const none = { kind: "none", place: "top-right", intensity: 0.3 } as const;
  const base = { motif: none, seed: options.seed ?? 0, preset } as const;
  switch (preset) {
    case "hero":
      return Composition.parse({
        ...base,
        photo: { placement: "full", shape: "rect", scale: 1, tilt: 0 },
        background: "solid",
        text: { anchor: mirror ? "bottom" : "bottom-left", align: mirror ? "center" : "left", panel: "none", headline: "bold", scale: "bold" },
        badge,
        cta: "pill",
      });
    case "split":
      return Composition.parse({
        ...base,
        photo: { placement: side("left"), shape: "rect", scale: 0.52, tilt: 0, ...whole },
        background: "solid",
        text: { anchor: `middle-${side("right")}`, align: "left", panel: "none", headline: "bold", scale: "bold" },
        badge,
        cta: "block",
      });
    case "poster":
      return Composition.parse({
        ...base,
        photo: options.picture === false ? { placement: "none", shape: "rect", scale: 0.7, tilt: 0 } : { placement: "bottom", shape: "rect", scale: 0.4, tilt: 0, ...whole },
        background: "solid",
        text: { anchor: mirror ? "top" : "top-left", align: mirror ? "center" : "left", panel: "none", headline: "bold", scale: "bold" },
        badge: options.offer === false ? badge : "number",
        cta: "block",
      });
    case "cutout":
      return Composition.parse({
        ...base,
        photo: { placement: side("right"), shape: "cutout", scale: 1, tilt: 0 },
        // Plain brand colour: a generated page would show the cutout itself as the page (layout.background "generated" draws the photo).
        background: "solid",
        text: { anchor: `middle-${side("left")}`, align: "left", panel: "none", headline: "bold", scale: "bold" },
        badge,
        cta: "pill",
      });
    case "caption":
      return Composition.parse({
        ...base,
        photo: { placement: "top", shape: "rect", scale: 0.8, tilt: 0 },
        background: "solid",
        text: { anchor: mirror ? "bottom" : "bottom-left", align: mirror ? "center" : "left", panel: "none", headline: "bold", scale: "bold" },
        badge,
        cta: "block",
      });
    case "luxe":
      return Composition.parse({
        ...base,
        photo: { placement: side("left"), shape: "rect", scale: 0.78, tilt: 0, ...whole },
        background: "solid",
        text: { anchor: "center", align: "center", panel: "none", headline: "caps", scale: "balanced" },
        badge,
        cta: "outline",
      });
    case "statement":
      return Composition.parse({
        ...base,
        photo: { placement: "none", shape: "rect", scale: 0.7, tilt: 0 },
        background: "solid",
        text: { anchor: mirror ? "center" : "middle-left", align: mirror ? "center" : "left", panel: "none", headline: short ? "huge" : "bold", scale: "bold" },
        badge,
        cta: "block",
      });
  }
}

/** The preset closest to a free composition's arrangement, for an answer that named none. */
export function nearestPreset(layout: Pick<Composition, "photo" | "badge">, needs: PresetNeeds): Preset {
  const wanted: Preset[] = (() => {
    switch (layout.photo.placement) {
      case "full":
        return ["hero", "caption", "split"];
      case "left":
      case "right":
        return ["split", "luxe", "hero"];
      case "top":
      case "bottom":
      case "band":
        return ["caption", "hero", "split"];
      case "inset":
      case "corner":
        return ["cutout", "split", "caption"];
      case "none":
        return needs.offer ? ["poster", "statement"] : ["statement"];
    }
  })();
  return [...wanted, "statement" as const].find((preset) => presetFits(preset, needs)) ?? "statement";
}
