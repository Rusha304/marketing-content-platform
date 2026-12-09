import { z } from "zod";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { CHANNELS, POST_FORMATS, TEMPLATE_KEYS, type Channel } from "@/lib/campaigns/model";
import { ACCENT_ROLES, COLOR_MODES, FONT_PAIRING_KEYS, LOGO_SPOTS, PHOTO_TREATMENTS } from "@/lib/design/art-schema";
import {
  BACKGROUND_STYLES,
  BADGE_STYLES,
  PRESETS,
  CTA_STYLES,
  HEADLINE_STYLES,
  MOTIF_PLACES,
  MOTIFS,
  PHOTO_PLACEMENTS,
  PHOTO_SHAPES,
  TEXT_ANCHORS,
  TEXT_PANELS,
  TEXT_SCALES,
} from "@/lib/design/layout/schema";

export const FACT_ATTRIBUTES = [
  "price",
  "discount",
  "promo_start_date",
  "promo_end_date",
  "feature",
  "terms",
  "contact",
  "location",
  "hours",
  "other",
] as const;

export type FactAttribute = (typeof FACT_ATTRIBUTES)[number];

export const ExtractedFact = z.object({
  subject: z.string().trim().min(1).max(300),
  attribute: z.enum(FACT_ATTRIBUTES),
  valueText: z.string().trim().min(1).max(2000),
  valueNumber: z.number().nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  valueDate: z.iso.date().nullable(),
  chunkOrdinal: z.number().int(),
  confidence: z.number().min(0).max(1),
});
export type ExtractedFact = z.infer<typeof ExtractedFact>;

export const ExtractedFacts = z.object({ facts: z.array(ExtractedFact).max(60) });
export type ExtractedFacts = z.infer<typeof ExtractedFacts>;

/** The second, independent reading: each fact with the exact words it was read from. */
export const CrosscheckFact = ExtractedFact.omit({ confidence: true }).extend({
  evidence: z.string().trim().min(1).max(500),
});
export const CrosscheckFacts = z.object({ facts: z.array(CrosscheckFact).max(60) });
export type CrosscheckFacts = z.infer<typeof CrosscheckFacts>;

/** What an image is, as the AI sees it: decides where it may be used. */
export const IMAGE_ROLES = ["logo", "product", "people", "scene", "texture", "graphic", "other"] as const;
export type ImageRole = (typeof IMAGE_ROLES)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/**
 * Read by the AI since the pipeline. Each is required in the schema the model
 * is sent, so it cannot leave one out, but null when it cannot tell; an older
 * cached answer without them, or a bad value, reads as null rather than
 * costing the description.
 */
export const ImageDescription = z.object({
  description: z.string().trim().min(1).max(1000),
  visibleText: z.string().max(4000),
  role: z
    .enum(IMAGE_ROLES)
    .nullable()
    .catch(null)
    .describe("What the image is. logo for any logo, wordmark or emblem, whichever brand it belongs to."),
  /** The point to keep in view when the image is cropped, from 0 to 1 on each axis. */
  focus: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
    .nullable()
    .catch(null)
    .describe("The point to keep in view when cropping: x and y from 0 to 1, measured from the top-left corner."),
  /** Its main colours, most prominent first. */
  colors: z.array(hex).max(5).nullable().catch(null).describe("Up to five main colours as #rrggbb, most prominent first."),
  quality: z
    .enum(["good", "fair", "poor"])
    .nullable()
    .catch(null)
    .describe("Whether it is sharp and well lit enough to show large in a social post."),
});
export type ImageDescription = z.infer<typeof ImageDescription>;

/** A scanned document or a video, read by a model that accepts the file. */
export const DocumentReading = z.object({
  title: z.string().max(300),
  summary: z.string().max(2000),
  pages: z
    .array(z.object({ page: z.number().int().min(1).nullable(), text: z.string().max(20_000) }))
    .max(300),
});
export type DocumentReading = z.infer<typeof DocumentReading>;

export const StyleProfile = z.object({
  tone: z.object({
    voice: z.string().max(300),
    formality: z.enum(["casual", "neutral", "formal"]),
    traits: z.array(z.string().max(60)).max(10),
    avoid: z.array(z.string().max(60)).max(10),
  }),
  visual: z.object({
    palette: z.array(z.string().max(40)).max(8),
    imagery: z.string().max(300),
    layout: z.string().max(300),
  }),
});
export type StyleProfile = z.infer<typeof StyleProfile>;

// Campaign generation. The shapes follow the build spec; bounds are checked
// here, and stripped from what the model is sent (see lib/ai/wire.ts).

export const Claim = z.object({
  text: z.string().trim().min(1).max(500),
  factId: z.uuid().nullable(),
});

export const Slide = z.object({
  headline: z.string().trim().max(200),
  body: z.string().trim().max(1000).optional(),
});

/**
 * The post's creative idea, written before the copy so each post in a
 * campaign takes its own angle. Since content-type recipes, also the type the
 * post follows (the campaign's, or the writer's own pick when the campaign
 * asked for none) and the shape it takes; each is dropped on its own when it
 * does not parse, so a bad label never costs the concept.
 */
export const Concept = z.object({
  angle: z.string().trim().max(300),
  hook: z.string().trim().max(300),
  visual: z.string().trim().max(400),
  type: z.enum(CONTENT_TYPES).optional().catch(undefined),
  shape: z.string().trim().max(300).optional().catch(undefined),
});
export type Concept = z.infer<typeof Concept>;

/**
 * Lengths the writer is asked to keep to for the words on the graphic, so they
 * sit on it whole. They guide the writer and the reviewer; they are not where
 * an answer is refused (see ImageText).
 */
// The subline sits in a column beside or below the photo, about 20 to 40 characters wide and three lines
// deep (two on a wide image): a real model writing to 120 left most layouts drawing it at the smallest size.
export const IMAGE_TEXT_LIMITS = { headline: 60, subline: 80, cta: 24, badge: 28 } as const;

/**
 * The most each may hold before the answer is treated as nonsense. No larger
 * than the post's own headline and button, which the graphic already falls
 * back to, and small enough for the stored image_text (at most 4000 bytes,
 * three a character in Korean).
 */
const IMAGE_TEXT_CAPS = { headline: 200, subline: 300, cta: 80, badge: 80 } as const;

/**
 * The words written for the graphic, separate from the caption. A label a
 * little over its limit is kept: the graphic shrinks a label that does not
 * fit rather than cutting it, and the review asks for shorter words. Refusing
 * it would throw away every post written in the same answer.
 */
export const ImageText = z.object({
  headline: z.string().trim().max(IMAGE_TEXT_CAPS.headline),
  subline: z.string().trim().max(IMAGE_TEXT_CAPS.subline),
  cta: z.string().trim().max(IMAGE_TEXT_CAPS.cta),
  badge: z.string().trim().max(IMAGE_TEXT_CAPS.badge).nullable().optional(),
});
export type ImageText = z.infer<typeof ImageText>;

export const PostDraft = z.object({
  channel: z.enum(CHANNELS),
  /** BCP 47, such as "en" or "ko". */
  language: z.string().trim().min(2).max(35),
  format: z.enum(POST_FORMATS),
  headline: z.string().trim().min(1).max(300),
  caption: z.string().trim().min(1).max(5000),
  cta: z.string().trim().max(200),
  // Models write "" for no link as often as null.
  link: z.union([z.url({ protocol: /^https?$/ }).max(2048), z.literal("")]).nullable(),
  hashtags: z.array(z.string().trim().max(100)).max(30),
  slides: z.array(Slide).max(20).optional(),
  claims: z.array(Claim).max(60),
  templateKey: z.string().max(40),
  assetId: z.uuid().nullable(),
  // Since the pipeline. A concept or graphic text that does not parse is
  // dropped rather than costing the post: the graphic then shows the post's
  // own headline and button.
  concept: Concept.optional().catch(undefined),
  imageText: ImageText.optional().catch(undefined),
});
export type PostDraft = z.infer<typeof PostDraft>;

/**
 * One option for a campaign's one post: the same post runs on every channel
 * once a person picks it. The caption is the message as it reads on a
 * roomy channel; each channel's version is written from it afterwards.
 */
export const CampaignOption = z.object({
  angle: z.string().trim().min(1).max(200),
  headline: z.string().trim().min(1).max(300),
  caption: z.string().trim().min(1).max(3000),
  imageText: ImageText,
  claims: z.array(Claim).max(60),
});
export type CampaignOption = z.infer<typeof CampaignOption>;

export const CampaignOptions = z.object({ options: z.array(CampaignOption).min(1).max(3) });
export type CampaignOptions = z.infer<typeof CampaignOptions>;

/** What a language's posts were adapted for: a register and up to six notes on what changed and why. */
export const ADAPTATION_ASPECTS = ["tone", "formality", "cta", "numbers_dates", "imagery", "humor", "holidays", "length", "hashtags"] as const;
export type AdaptationAspect = (typeof ADAPTATION_ASPECTS)[number];
export const FORMALITY_LEVELS = ["casual", "neutral", "polite", "formal"] as const;
export type Formality = (typeof FORMALITY_LEVELS)[number];

export const Adaptation = z.object({
  formality: z.enum(FORMALITY_LEVELS),
  notes: z
    .array(
      z.object({
        aspect: z.enum(ADAPTATION_ASPECTS),
        /** A model's note, in English. One that is too long is dropped, not refused. */
        note: z.string().trim().min(1).max(300).optional().catch(undefined),
        /**
         * The offline writer's note: a message key the interface words in the
         * reader's language. Models sometimes write prose here; that is dropped
         * rather than refusing the posts that came with it.
         */
        template: z.string().regex(/^[a-z]{2}(?:-[A-Za-z]+)?\.[a-zA-Z]+$/).optional().catch(undefined),
      }),
    )
    .max(6),
});
export type Adaptation = z.infer<typeof Adaptation>;

export const CampaignDraft = z.object({
  brief: z.object({
    audience: z.string().trim().max(1000),
    objective: z.string().trim().max(1000),
    mainMessage: z.string().trim().max(1000),
    callToAction: z.string().trim().max(500),
    sourcesUsed: z.array(z.uuid()).max(100),
  }),
  posts: z.array(PostDraft).min(1).max(CHANNELS.length),
  missing: z.array(z.object({ field: z.string().max(60), reason: z.string().max(500) })).max(20),
  /**
   * How the first language's posts were adapted to its readers. Optional, and
   * a malformed one is dropped, so the notes never cost the posts.
   */
  adaptation: Adaptation.optional().catch(undefined),
});
export type CampaignDraft = z.infer<typeof CampaignDraft>;

/** Posts written natively in one more language, from the brief and the facts. */
export const Transcreation = z.object({
  posts: z.array(PostDraft).min(1).max(CHANNELS.length),
  adaptation: Adaptation.optional().catch(undefined),
});
export type Transcreation = z.infer<typeof Transcreation>;

/** One post written again, to an instruction ("shorter, more formal"). */
export const Rewrite = z.object({ post: PostDraft });
export type Rewrite = z.infer<typeof Rewrite>;

/**
 * Sentences in posts that nothing the business gave supports, by the ids the
 * prompt numbered them with. A long reason is cut by the caller rather than
 * refused, so one wordy answer never throws the check away.
 */
export const ClaimCheck = z.object({
  results: z.array(z.object({ id: z.string().trim().min(1).max(80), reason: z.string() })).max(100),
});
export type ClaimCheck = z.infer<typeof ClaimCheck>;

/**
 * The schema with one more rule: exactly one post per requested channel. A
 * draft that misses or repeats a channel counts as invalid output, so the
 * router asks again once with the problem stated.
 */
export function onePostPerChannel<S extends z.ZodType<{ posts: { channel: Channel }[] }>>(schema: S, channels: readonly Channel[]) {
  return schema.superRefine((value, context) => {
    const written = value.posts.map((post) => post.channel);
    const exact =
      written.length === channels.length && channels.every((channel) => written.filter((c) => c === channel).length === 1);
    if (!exact) {
      context.addIssue({
        code: "custom",
        message: `Write exactly one post for each of these channels and no others: ${channels.join(", ")}. You wrote: ${written.join(", ") || "none"}.`,
        path: ["posts"],
      });
    }
  });
}


// The AI pipeline.

/**
 * The composition as a model writes it: every choice from the layout's lists
 * (lib/design/layout/schema.ts), numbers left loose. sanitizeDesign clamps
 * the numbers and parses the result with Composition, so whatever comes back
 * can be built. Kept apart from Composition because the wire form sent to a
 * model lists every property and carries no defaults or bounds.
 */
export const LayoutAnswer = z.object({
  photo: z.object({
    placement: z.enum(PHOTO_PLACEMENTS),
    shape: z.enum(PHOTO_SHAPES),
    scale: z.number(),
    tilt: z.number(),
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
    intensity: z.number(),
  }),
  badge: z.enum(BADGE_STYLES),
  cta: z.enum(CTA_STYLES),
  seed: z.number(),
  /** The ad layout chosen (lib/design/layout/presets.ts); it decides the rest of the layout. Null: the nearest to the parts is used. */
  preset: z.enum(PRESETS).nullish(),
});
export type LayoutAnswer = z.infer<typeof LayoutAnswer>;

/**
 * The art director's answer for one post: the layout it composed, the art
 * direction drawn on it, and the closest of the fixed templates as the
 * fallback a person can switch to. The idea comes first, so a model settles
 * on it before it picks the parts. Numbers are clamped and choices checked by
 * sanitizeDesign (lib/ai/pipeline.ts) before they reach the design.
 */
export const ArtAnswer = z.object({
  /**
   * One or two sentences on the idea of the layout, for the reviewer and the
   * person. Accepted long and cut to 400 characters by sanitizeDesign: a
   * model writes it first and freely, and a long one must not fail the design.
   */
  rationale: z.string().trim().max(1000),
  layout: LayoutAnswer,
  /** The closest fixed template, kept as the fallback. */
  template: z.enum(TEMPLATE_KEYS),
  /** The photo to use (an offered asset id), or null for none. */
  photo: z.uuid().nullable(),
  /**
   * What an AI illustration in the photo's place should show, when the
   * layout has a photo but no offered photo fits; null otherwise. Cut to 300
   * characters by sanitizeDesign.
   */
  illustration: z.string().trim().max(600).nullable(),
  /** A generated background (an offered id), or null. */
  background: z.uuid().nullable(),
  mode: z.enum(COLOR_MODES),
  accent: z.enum(ACCENT_ROLES),
  fonts: z.enum(FONT_PAIRING_KEYS as [string, ...string[]]),
  photoTreatment: z.enum(PHOTO_TREATMENTS),
  logo: z.enum(LOGO_SPOTS),
});
export type ArtAnswer = z.infer<typeof ArtAnswer>;

export const REVIEW_AREAS = [
  "copy",
  "facts",
  "excluded",
  "tone",
  "image_text",
  "text_fit",
  "layout",
  "contrast",
  "photo",
  "logo",
  "brand",
  "cta",
  "variety",
] as const;
export type ReviewArea = (typeof REVIEW_AREAS)[number];

/** How a problem is fixed: rewrite words, redesign, change the photo, or leave it to a person. */
export const FIX_KINDS = ["rewrite_copy", "rewrite_image_text", "redesign", "swap_photo", "needs_person"] as const;
export type FixKind = (typeof FIX_KINDS)[number];

export const ReviewIssue = z.object({
  area: z.enum(REVIEW_AREAS),
  severity: z.enum(["minor", "major"]),
  problem: z.string().trim().min(1).max(400),
  fix: z.enum(FIX_KINDS),
  instruction: z.string().trim().max(400),
});
export type ReviewIssue = z.infer<typeof ReviewIssue>;

/** The reviewer's verdict on one post: copy and finished graphic together. */
export const ReviewVerdict = z.object({
  /** "Would a professional designer and copywriter publish this?", 1 to 10. */
  score: z.number().min(1).max(10),
  issues: z.array(ReviewIssue).max(12),
  /** Alt text for the graphic: what it shows, in the post's language. */
  altText: z.string().trim().max(500),
  /** For the human reviewer: what to look at, in one or two sentences, in English. */
  summary: z.string().trim().max(400),
});
export type ReviewVerdict = z.infer<typeof ReviewVerdict>;

/** The polished copy: only the parts that needed fixing change; the rest come back as they were. */
export const Polish = z.object({ post: PostDraft });
export type Polish = z.infer<typeof Polish>;

/** What the AI reads off a brand's logo, style references and website. */
export const BrandReading = z.object({
  palette: z.object({
    primary: hex,
    secondary: hex,
    accent: hex,
    background: hex,
    text: hex,
  }),
  fonts: z.enum(FONT_PAIRING_KEYS as [string, ...string[]]),
  mood: z.array(z.string().trim().max(40)).max(6),
  imagery: z.string().trim().max(300),
  /** Whether the logo is drawn for light or dark backgrounds, and if it has its own background. */
  logo: z
    .object({ tone: z.enum(["dark", "light", "colorful"]), transparent: z.boolean() })
    .nullable()
    .catch(null),
  notes: z.string().trim().max(400),
});
export type BrandReading = z.infer<typeof BrandReading>;

/** What the AI suggests for a new campaign from its sources. */
export const CampaignSuggestionAnswer = z.object({
  name: z.string().trim().max(120),
  audience: z.string().trim().max(300),
  keyMessage: z.string().trim().max(300),
  objective: z.enum(["promotion", "launch", "event", "awareness"]),
  desiredAction: z.enum(["buy", "book", "quote", "visit", "contact", "learn_more", "sign_up"]),
  /**
   * The facts worth mentioning, most important first: ids from the list given.
   * Any string is accepted here (models sometimes answer with a fact's words);
   * suggestCampaign keeps only what maps to a listed fact, so one wrong item
   * never throws away the name, audience and message.
   */
  keyFacts: z.array(z.string().trim().max(400)).max(20),
});
export type CampaignSuggestionAnswer = z.infer<typeof CampaignSuggestionAnswer>;

/** The label the AI suggests for an upload. */
export const SourceLabel = z.object({
  role: z.enum(["fact_source", "style_reference", "asset_only"]),
  reason: z.string().trim().max(300),
});
export type SourceLabel = z.infer<typeof SourceLabel>;

/** A second opinion on text that looked like it might carry instructions for an AI. */
export const InjectionVerdict = z.object({
  results: z.array(z.object({ index: z.number().int().min(0), injection: z.boolean(), reason: z.string().max(300) })).max(50),
});
export type InjectionVerdict = z.infer<typeof InjectionVerdict>;
