/**
 * Campaign vocabulary shared by the form, the job runner, the AI layer and the
 * database (the same values are enums in the campaigns migration).
 */

import type { ContentType, Tone } from "@/lib/analytics/taxonomy";

export const CHANNELS = ["bluesky", "linkedin", "instagram", "facebook"] as const;
export type Channel = (typeof CHANNELS)[number];

export const OBJECTIVES = ["promotion", "launch", "event", "awareness"] as const;
export type Objective = (typeof OBJECTIVES)[number];

export const DESIRED_ACTIONS = ["buy", "book", "quote", "visit", "contact", "learn_more", "sign_up"] as const;
export type DesiredAction = (typeof DESIRED_ACTIONS)[number];

export const POST_FORMATS = ["single", "carousel"] as const;
export type PostFormat = (typeof POST_FORMATS)[number];

/**
 * Design templates. Every post starts on one (chooseTemplate picks it) and a
 * person can switch in the editor. The list is also in the database
 * (`private.template_keys`); keep the two equal.
 */
export const TEMPLATE_KEYS = [
  "photo-overlay",
  "split",
  "announcement",
  "offer-badge",
  "quote",
  "carousel",
  "offer-poster",
  "editorial",
  "spotlight",
  "sticker",
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

/** The template for a post when nothing else is known about it (an unreadable design, an old row). */
export function defaultTemplate(format: PostFormat, hasImage: boolean): TemplateKey {
  if (format === "carousel") return "carousel";
  return hasImage ? "photo-overlay" : "announcement";
}

export interface TemplateChoice {
  format: PostFormat;
  /** Whether the post has a photo of its own. */
  hasImage: boolean;
  /** The campaign's content type, when one was chosen. */
  contentType: ContentType | null;
  /** The campaign's tone. Not used yet: every template takes its colours from the kit whatever the tone. */
  tone: Tone | null;
  /** Whether the post states an offer a fact backs (a badge can be drawn for it, see pickBadge). */
  hasOffer: boolean;
}

/**
 * The template a new post starts on, from what the post is for rather than
 * what the model asks for, so the same kind of post always looks the same
 * way. An offer is the hero when there is one; a photo, when there is one,
 * gets a template that shows it.
 */
export function chooseTemplate({ format, hasImage, contentType, hasOffer }: TemplateChoice): TemplateKey {
  if (format === "carousel") return "carousel";
  switch (contentType) {
    case "promotional":
      if (hasOffer) return hasImage ? "offer-badge" : "offer-poster";
      return hasImage ? "photo-overlay" : "spotlight";
    case "announcement":
      return hasImage ? "split" : "announcement";
    case "social_proof":
      return "quote";
    case "entertaining":
    case "interactive":
      return "sticker";
    case "inspirational":
      return hasImage ? "photo-overlay" : "editorial";
    case "behind_the_scenes":
    case "informative":
      return hasImage ? "split" : "editorial";
    case null:
      return hasImage ? "photo-overlay" : "announcement";
  }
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
/** Files of a campaign's own (a flyer, a promo sheet) dropped in the new-campaign form. Mirrors create_campaign. */
export const MAX_CAMPAIGN_FILES = 20;

/**
 * The business files a new campaign uses, and those it leaves out because
 * they look like a one-time offer (`offers`, as private.looks_like_offer
 * reads them): the form says how many were left out.
 */
export function splitOfferFiles<T extends { id: string }>(files: T[], offers: ReadonlySet<string>): { used: T[]; leftOut: T[] } {
  return { used: files.filter((file) => !offers.has(file.id)), leftOut: files.filter((file) => offers.has(file.id)) };
}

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

/** The limits the form and the server share; counted as the text will be saved. */
export const CAMPAIGN_TEXT_LIMITS = {
  name: { max: 120, required: true },
  audience: { max: 500, required: true },
  objectiveDetails: { max: 500 },
  targetUrl: { max: 2048, link: true },
  keyMessage: { max: 500 },
  offer: { max: 500 },
} as const;

export type CampaignTextField = keyof typeof CAMPAIGN_TEXT_LIMITS;
