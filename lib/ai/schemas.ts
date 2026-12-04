import { z } from "zod";
import { CHANNELS, POST_FORMATS, type Channel } from "@/lib/campaigns/model";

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

export const ImageDescription = z.object({
  description: z.string().trim().min(1).max(1000),
  visibleText: z.string().max(4000),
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
});
export type PostDraft = z.infer<typeof PostDraft>;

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

/** Statements in posts that the facts do not support. */
export const ClaimCheck = z.object({
  results: z
    .array(z.object({ post: z.number().int().min(0), statement: z.string().trim().min(1).max(500), reason: z.string().max(300) }))
    .max(100),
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
