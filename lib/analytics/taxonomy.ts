/**
 * The content-type vocabulary shared by the campaign form, the classifier,
 * analytics and recommendations (the same values are enums in the
 * content_types migration). Safe to import in the browser.
 */

export const CONTENT_TYPES = [
  "informative",
  "entertaining",
  "inspirational",
  "promotional",
  "announcement",
  "behind_the_scenes",
  "social_proof",
  "interactive",
] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

export const TONES = ["playful", "warm", "professional", "bold"] as const;
export type Tone = (typeof TONES)[number];

/** Where a label came from. The classifier never replaces a person's choice. */
export const LABEL_SOURCES = ["campaign", "classifier", "person"] as const;
export type LabelSource = (typeof LABEL_SOURCES)[number];

export function isContentType(value: unknown): value is ContentType {
  return typeof value === "string" && (CONTENT_TYPES as readonly string[]).includes(value);
}

export function isTone(value: unknown): value is Tone {
  return typeof value === "string" && (TONES as readonly string[]).includes(value);
}
