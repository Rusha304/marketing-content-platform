import type { ChecklistField } from "@/lib/facts/placeholders";

/**
 * The sentences of a post, for the check of what they state against the
 * business's facts (lib/ai/campaign.ts checkStatements).
 *
 * Each sentence keeps its exact text as stored, so a flag can point at it and
 * "Remove" can cut it, and a shown text with every placeholder filled in (the
 * value a person supplied, or a marker that it is still to be confirmed), so
 * the checker never reads a gap. Hashtags, the link and the button label are
 * left out: none of them states a fact.
 */

export interface Sentence {
  /** Stable within one check: "caption.3", "slides.1.body.0". */
  id: string;
  /** Where it sits: "headline", "caption", "slides.1.body", "image_text.subline"... */
  part: string;
  /** Exactly as stored, placeholders included. */
  text: string;
  /** As the checker reads it: placeholders filled in or marked. */
  shown: string;
}

export interface PostWords {
  headline: string;
  caption: string;
  slides?: { headline?: string; body?: string }[];
  imageText?: { headline?: string; subline?: string; badge?: string | null };
}

const TOKEN = /\{\{confirm:([a-z_]+)\}\}/g;
const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;
const URL = /\b(?:https?:\/\/|www\.)\S+/giu;

/** The value a person supplied for a placeholder, or a marker that it is still to be confirmed. */
export function fillPlaceholders(text: string, supplied: Partial<Record<ChecklistField, string>>): string {
  return text.replace(TOKEN, (_token, field: string) => {
    const value = supplied[field as ChecklistField];
    return value ? value : `[${field.replace(/_/g, " ")}: to be confirmed]`;
  });
}

/** Sentences in one piece of text, trimmed, each a substring of the text. */
function splitSentences(text: string, language: string): string[] {
  const out: string[] = [];
  let segmenter: Intl.Segmenter | null = null;
  try {
    segmenter = new Intl.Segmenter(language, { granularity: "sentence" });
  } catch {
    segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  }
  for (const line of text.split(/\r?\n/u)) {
    for (const { segment } of segmenter.segment(line)) {
      const sentence = segment.trim();
      if (sentence) out.push(sentence);
    }
  }
  return out;
}

/** Whether a sentence says anything once hashtags, links and punctuation are gone. */
function hasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text.replace(TOKEN, " ").replace(URL, " ").replace(HASHTAG, " "));
}

/** The sentences a post states, in reading order, each once. */
export function postSentences(post: PostWords, language: string, supplied: Partial<Record<ChecklistField, string>>): Sentence[] {
  const parts: [string, string | undefined][] = [
    ["headline", post.headline],
    ["caption", post.caption],
    ...(post.slides ?? []).flatMap((slide, index): [string, string | undefined][] => [
      [`slides.${index}.headline`, slide.headline],
      [`slides.${index}.body`, slide.body],
    ]),
    ["image_text.headline", post.imageText?.headline],
    ["image_text.subline", post.imageText?.subline],
    ["image_text.badge", post.imageText?.badge ?? undefined],
  ];
  const seen = new Set<string>();
  const sentences: Sentence[] = [];
  for (const [part, text] of parts) {
    if (!text?.trim()) continue;
    splitSentences(text, language).forEach((sentence, index) => {
      if (!hasWords(sentence)) return;
      const key = normalise(sentence);
      if (seen.has(key)) return;
      seen.add(key);
      sentences.push({ id: `${part}.${index}`, part, text: sentence, shown: fillPlaceholders(sentence, supplied) });
    });
  }
  return sentences;
}

// ---------------------------------------------------------------- what the facts already say

/** Lower case, one kind of quote and dash, no punctuation runs: for comparing words. */
export function normalise(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(
  (
    "a an the and or but of to in on at for with from by as is are was were be been being it its this that these those our your " +
    "we you they he she his her their them us my me i so than then there here what which who whom how when where why not no all " +
    "any some each every more most very just also only into out up down over under about after before while because if can will " +
    "would should could may might must do does did has have had come comes see"
  ).split(" "),
);

/** Content words: letters and digits runs, minus small words; a final plural "s" is dropped. */
function words(text: string): string[] {
  return (normalise(text).match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu) ?? [])
    .filter((word) => !STOP.has(word) && (word.length > 2 || /\p{N}/u.test(word)))
    .map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

/** Character pairs of the letters only, for scripts written without spaces. */
function pairs(text: string): string[] {
  const letters = Array.from(normalise(text).replace(/[^\p{L}\p{N}]/gu, ""));
  return letters.slice(1).map((letter, index) => letters[index]! + letter);
}

const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/**
 * Whether what the sentence says is already said by one of the texts it may
 * rest on (a fact, an excerpt, the campaign form): nearly all its content
 * words, or for Chinese, Japanese and Thai its character pairs, appear in one
 * of them. Korean is written with spaces and compares by words.
 */
export function restsOn(sentence: string, texts: readonly string[]): boolean {
  const spaceless = SPACELESS.test(sentence);
  const mine = spaceless ? pairs(sentence) : words(sentence);
  if (mine.length === 0) return true;
  const need = spaceless ? 0.7 : mine.length <= 3 ? 1 : 0.75;
  return texts.some((text) => {
    const theirs = new Set(spaceless ? pairs(text) : words(text));
    if (theirs.size === 0) return false;
    return mine.filter((unit) => theirs.has(unit)).length / mine.length >= need;
  });
}

/** Whether a sentence is only names (the campaign's, the business's, its products') with nothing stated about them. */
export function onlyNames(sentence: string, names: readonly string[]): boolean {
  const mine = words(sentence);
  if (mine.length === 0) return true;
  const known = new Set(names.flatMap((name) => words(name)));
  return mine.every((word) => known.has(word));
}
