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

/** At most this many languages per campaign; the first is the one drafted first. */
export const MAX_LANGUAGES = 5;

/** A canonical BCP 47 tag ("en", "ko", "pt-BR"), or null when the text is not one. */
export function canonicalLanguage(tag: string): string | null {
  try {
    const [canonical] = Intl.getCanonicalLocales(tag.trim());
    return canonical ?? null;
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
