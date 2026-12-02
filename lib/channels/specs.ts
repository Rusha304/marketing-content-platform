import type { Channel } from "@/lib/campaigns/model";

/**
 * What each channel accepts, from the platforms' official documentation as
 * checked on 1 December 2026 (sources and caveats in docs/decisions.md).
 * Where a platform documents no limit, the value here is the app's own,
 * conservative choice, marked as such.
 */
export interface ChannelLimits {
  /** Caption, hashtag line and link together, as the channel counts them. */
  maxLength: number;
  /** Bluesky counts graphemes; the others count UTF-16 code units. */
  graphemes: boolean;
  /** Also a UTF-8 byte limit (Bluesky), or null. */
  maxBytes: number | null;
  maxHashtags: number;
  /** Images in one multi-image post, or null when the app posts a single image. */
  carousel: { min: number; max: number } | null;
}

export const CHANNEL_LIMITS: Record<Channel, ChannelLimits> = {
  // app.bsky.feed.post text: 300 graphemes and 3000 bytes; visible link text
  // and #tags in the text count. embed.images takes up to 4 images. No hashtag
  // count limit; 3 is the app's choice.
  bluesky: { maxLength: 300, graphemes: true, maxBytes: 3000, maxHashtags: 3, carousel: { min: 2, max: 4 } },
  // 3,000 characters (in-app and the old ugcPosts API; the Posts API does not
  // say). No hashtag limit documented; 5 is the app's choice. Multi-image posts
  // (2-20 images) are to be confirmed with the Posts API in M7.
  linkedin: { maxLength: 3000, graphemes: false, maxBytes: null, maxHashtags: 5, carousel: { min: 2, max: 20 } },
  // 2,200 characters. The API docs still say 30 hashtags but the app allows 5,
  // so 5. Carousels take 2-20 items; 10 is used because the API's own error
  // text still says 10.
  instagram: { maxLength: 2200, graphemes: false, maxBytes: null, maxHashtags: 5, carousel: { min: 2, max: 10 } },
  // No official text limit (63,206 is a 2011 in-app figure); 5,000 is the
  // app's choice for a Page post. No hashtag limit; 5 is the app's choice.
  facebook: { maxLength: 5000, graphemes: false, maxBytes: null, maxHashtags: 5, carousel: null },
};

/** Image sizes the designs export, by ratio. */
export const IMAGE_SIZES = {
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "1.91:1": { width: 1200, height: 628 },
  "9:16": { width: 1080, height: 1920 },
} as const;

export type ImageRatio = keyof typeof IMAGE_SIZES;

/** How each channel takes images. */
export const CHANNEL_IMAGES: Record<
  Channel,
  { ratios: ImageRatio[]; formats: ("image/jpeg" | "image/png")[]; maxBytes: number; linkClickable: boolean }
> = {
  // Any image type; 2,000,000 bytes per image; no documented ratio range.
  bluesky: { ratios: ["1:1", "4:5", "1.91:1"], formats: ["image/jpeg", "image/png"], maxBytes: 2_000_000, linkClickable: true },
  // JPG, GIF or PNG through the API (no WebP); 5 MB in-app; ratios 3:1 to 4:5.
  linkedin: { ratios: ["1:1", "4:5", "1.91:1"], formats: ["image/jpeg", "image/png"], maxBytes: 5_000_000, linkClickable: true },
  // JPEG only; 8 MB; feed ratios 4:5 to 1.91:1 through the API. Links in
  // captions are not clickable.
  instagram: { ratios: ["1:1", "4:5", "1.91:1"], formats: ["image/jpeg"], maxBytes: 8_000_000, linkClickable: false },
  // JPEG, PNG and more; under 10 MB.
  facebook: { ratios: ["1:1", "4:5", "1.91:1"], formats: ["image/jpeg", "image/png"], maxBytes: 9_900_000, linkClickable: true },
};
