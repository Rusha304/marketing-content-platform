/**
 * Campaign vocabulary shared by the form, the job runner, the AI layer and the
 * database (the same values are enums in the campaigns migration).
 */

export const CHANNELS = ["bluesky", "linkedin", "instagram", "facebook"] as const;
export type Channel = (typeof CHANNELS)[number];

export const OBJECTIVES = ["promotion", "launch", "event", "awareness"] as const;
export type Objective = (typeof OBJECTIVES)[number];

export const DESIRED_ACTIONS = ["buy", "book", "quote", "visit", "contact", "learn_more", "sign_up"] as const;
export type DesiredAction = (typeof DESIRED_ACTIONS)[number];

export const POST_FORMATS = ["single", "carousel"] as const;
export type PostFormat = (typeof POST_FORMATS)[number];

/** Design templates (built in M5). A draft names one per post. */
export const TEMPLATE_KEYS = ["photo-overlay", "split", "announcement", "offer-badge", "quote", "carousel"] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export function defaultTemplate(format: PostFormat, hasImage: boolean): TemplateKey {
  if (format === "carousel") return "carousel";
  return hasImage ? "photo-overlay" : "announcement";
}

/** At most this many languages per campaign; the first is the one drafted first. Each costs one writing call. */
export const MAX_LANGUAGES = 5;

/**
 * The content languages offered, each written natively offline too. Chinese
 * is zh-Hans: the script, not the region, decides fonts and line breaking.
 * Any other BCP 47 tag can still be typed in.
 */
export const CONTENT_LANGUAGES = ["en", "ko", "es", "ja", "zh-Hans", "hi"] as const;
export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];
/** The most sources one campaign can draw on (create_campaign enforces it too). */
export const MAX_SOURCES = 50;

const knownLanguages = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/**
 * A canonical BCP 47 tag ("en", "ko", "pt-BR") for a language people use, or
 * null: not a tag, a primary language that is not two or three letters
 * ("japanese"), more than two subtags after it, or a language no one has
 * named.
 */
export function canonicalLanguage(tag: string): string | null {
  try {
    const [canonical] = Intl.getCanonicalLocales(tag.trim());
    if (!canonical || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(canonical)) return null;
    const primary = canonical.split("-")[0]!;
    return knownLanguages.of(primary) ? canonical : null;
  } catch {
    return null;
  }
}

/** A fact as the generator, the verifier and the prompts see it. */
export interface FactValue {
  id: string;
  subject: string;
  attribute: FactAttributeName;
  valueText: string;
  valueNumber: number | null;
  currency: string | null;
  /** ISO 8601 date. */
  valueDate: string | null;
}

export type FactAttributeName =
  | "price"
  | "discount"
  | "promo_start_date"
  | "promo_end_date"
  | "feature"
  | "terms"
  | "contact"
  | "location"
  | "hours"
  | "other";
