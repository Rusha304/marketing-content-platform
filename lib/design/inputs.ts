import type { BrandColors, BrandFonts } from "@/lib/brand/defaults";

/** A post's copy, as the graphic reads it. */
export interface PostCopy {
  format: "single" | "carousel";
  /** BCP 47 tag; Korean text wraps between words. */
  language: string;
  headline: string;
  caption: string;
  cta: string;
  /** A carousel's slides; the first is the cover and the last the closing call to action. */
  slides: { headline?: string; body?: string }[];
  /** The photo the post was written with, if any. */
  assetId: string | null;
  /**
   * Words written for the graphic itself, shorter than the post's own: a
   * single image shows these instead of the headline, caption lead and call
   * to action when they are set (typed text still wins).
   */
  imageText?: { headline?: string; subline?: string; cta?: string; badge?: string | null };
}

/** Everything a scene is built from besides the stored design document. */
export interface DesignInputs {
  post: PostCopy;
  /** Short offer text in the post's own words that a cited fact backs ("20% off"), for the badge slot. */
  badge: string | null;
  /** `logoTone`: how the logo is drawn, as the AI read it; a colour mode whose page would hide it gives way (lib/design/art.ts). */
  brand: { colors: BrandColors; fonts: BrandFonts; hasLogo: boolean; logoTone?: "dark" | "light" | "colorful" | null };
  /** How a detail still to be supplied shows in a graphic: "promo_end_date" → "[End date]". */
  placeholder: (field: string) => string;
  /** Where each photo's subject is (fractions of the image, by asset id), so a crop keeps it in view. */
  photoFocus?: Record<string, { x: number; y: number }>;
  /**
   * The photos that have a cutout (the product with its plain background
   * removed), by asset id. A layout that stands the product on its own colours
   * draws an image layer whose assetId is cutoutKey(photo) (lib/design/cutout-key.ts).
   */
  photoCutouts?: Record<string, true>;
  /** The plain backdrop colour each studio shot was taken on (hex, by asset id), read when its cutout was made. */
  photoBackdrops?: Record<string, string>;
}
