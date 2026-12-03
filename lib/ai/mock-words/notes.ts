import type { Adaptation } from "@/lib/ai/schemas";
import { wordsFor } from "@/lib/ai/mock-words";
import { EN } from "@/lib/ai/mock-words/en";
import { ES } from "@/lib/ai/mock-words/es";
import { HI } from "@/lib/ai/mock-words/hi";
import { JA } from "@/lib/ai/mock-words/ja";
import { KO } from "@/lib/ai/mock-words/ko";
import { ZH } from "@/lib/ai/mock-words/zh";
import type { Words } from "@/lib/ai/mock-words/types";

/**
 * What the offline writer adapts in each language, as the comparison view's
 * "why". Each note is a message key (campaigns.languages.notes.<key>), so the
 * interface words it in the reader's language; the copy itself shows it.
 */
const NOTES = new Map<Words, Adaptation>([
  [
    EN,
    {
      formality: "casual",
      notes: [
        { aspect: "tone", template: "en.tone" },
        { aspect: "numbers_dates", template: "en.numbersDates" },
        { aspect: "cta", template: "en.cta" },
      ],
    },
  ],
  [
    KO,
    {
      formality: "polite",
      notes: [
        { aspect: "formality", template: "ko.formality" },
        { aspect: "numbers_dates", template: "ko.numbersDates" },
        { aspect: "length", template: "ko.length" },
      ],
    },
  ],
  [
    ES,
    {
      formality: "casual",
      notes: [
        { aspect: "formality", template: "es.formality" },
        { aspect: "numbers_dates", template: "es.numbersDates" },
        { aspect: "cta", template: "es.cta" },
        { aspect: "length", template: "es.length" },
      ],
    },
  ],
  [
    JA,
    {
      formality: "polite",
      notes: [
        { aspect: "formality", template: "ja.formality" },
        { aspect: "numbers_dates", template: "ja.numbersDates" },
        { aspect: "cta", template: "ja.cta" },
        { aspect: "length", template: "ja.length" },
      ],
    },
  ],
  [
    ZH,
    {
      formality: "neutral",
      notes: [
        { aspect: "numbers_dates", template: "zh.numbersDates" },
        { aspect: "tone", template: "zh.tone" },
        { aspect: "formality", template: "zh.formality" },
        { aspect: "length", template: "zh.length" },
      ],
    },
  ],
  [
    HI,
    {
      formality: "polite",
      notes: [
        { aspect: "formality", template: "hi.formality" },
        { aspect: "numbers_dates", template: "hi.numbersDates" },
        { aspect: "length", template: "hi.length" },
      ],
    },
  ],
]);

/** Every template key, for checking what a stored note may name. */
export const NOTE_TEMPLATES = new Set([...NOTES.values()].flatMap((adaptation) => adaptation.notes.map((note) => note.template!)));

/**
 * The offline writer's notes for a language: the table for the words it
 * writes in. A language it has no words for is written with English
 * sentences and that language's own number and date forms, so no table
 * describes it and it has no notes.
 */
export function mockAdaptation(language: string): Adaptation | null {
  const words = wordsFor(language);
  if (words === EN && !/^en\b/i.test(language)) return null;
  const notes = NOTES.get(words);
  return notes ? structuredClone(notes) : null;
}
