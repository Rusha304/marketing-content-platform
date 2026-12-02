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
}

/** Everything a scene is built from besides the stored design document. */
export interface DesignInputs {
  post: PostCopy;
  /** Short offer text in the post's own words that a cited fact backs ("20% off"), for the badge slot. */
  badge: string | null;
  brand: { colors: BrandColors; fonts: BrandFonts; hasLogo: boolean };
  /** How a detail still to be supplied shows in a graphic: "promo_end_date" → "[End date]". */
  placeholder: (field: string) => string;
}
