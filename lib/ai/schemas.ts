import { z } from "zod";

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
