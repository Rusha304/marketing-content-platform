import type { Formality } from "@/lib/ai/schemas";
import type { Channel, FactValue } from "@/lib/campaigns/model";
import { composeText, measure } from "@/lib/channels/limits";
import type { ChannelLimits } from "@/lib/channels/specs";
import { factValues } from "@/lib/facts/crosscheck";
import { readValues, sameValue } from "@/lib/facts/verify";
import { placeholdersIn, withoutPlaceholders } from "@/lib/facts/placeholders";

/**
 * The campaign's languages side by side: what can be measured in each post
 * without a model (length against the channel's limit, sentences, emoji,
 * hashtags and the register the copy is written in), and how each language
 * wrote the same fact. Everything here is computed from the copy.
 */

export interface ComparedPost {
  language: string;
  channel: Channel;
  caption: string;
  hashtags: string[];
  link: string | null;
  claims: { text: string; factId: string | null }[];
}

export interface PostMeasures {
  /** As the channel counts it, with the hashtags and the link. */
  length: number;
  max: number;
  sentences: number;
  emoji: number;
  hashtags: number;
  formality: { level: Formality; signals: string[] };
}

// An emoji as a reader counts it: one per grapheme, so a family or a flag is one and ™ or ® is none.
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\u{FE0F}|\p{Regional_Indicator}{2}|\u{20E3}/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const emojiCount = (text: string) => [...graphemes.segment(text)].filter(({ segment }) => EMOJI.test(segment)).length;

/** Sentences as the language's own rules split them, placeholders and blank lines left out. */
function sentenceCount(text: string, language: string): number {
  let segmenter: Intl.Segmenter;
  try {
    segmenter = new Intl.Segmenter(language, { granularity: "sentence" });
  } catch {
    segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  }
  let count = 0;
  for (const line of withoutPlaceholders(text).split("\n")) {
    for (const { segment } of segmenter.segment(line)) if (/[\p{L}\p{N}]/u.test(segment)) count++;
  }
  return count;
}

// A Devanagari letter or mark; the danda (।) and digits end a word.
const DEVANAGARI_LETTER = String.raw`(?:(?=\p{Script=Devanagari})[\p{L}\p{M}])`;
/** Whole Hindi words: करोड़ (crore) is not करो, and आपूर्ति (supply) is not आप. */
const hindiWords = (words: string) => new RegExp(String.raw`(?<!${DEVANAGARI_LETTER})(?:${words})(?!${DEVANAGARI_LETTER})`, "gu");

/** What marks a register in each language: the words found are shown as the reason. */
const REGISTERS: Record<string, { level: Formality; markers: RegExp }[]> = {
  en: [
    { level: "formal", markers: /\b(?:we are pleased|cordially|kindly|please|we look forward|enquiries|reserve your)\b/gi },
    { level: "casual", markers: /\b(?:don't|you're|we're|it's|let's|can't|won't)\b|!/gi },
  ],
  // An ending is followed by anything but Hangul: punctuation, a space, an emoji or "~".
  ko: [
    { level: "formal", markers: /(?:니다|십시오|습니까)(?!\p{Script=Hangul})/gu },
    { level: "polite", markers: /요(?!\p{Script=Hangul})/gu },
  ],
  // Accented letters are not \w, so words are bounded by letters, not \b.
  es: [
    {
      level: "formal",
      markers: /(?<![A-Za-záéíóúüñ])(?:usted(?:es)?|le invitamos|le esperamos|le presentamos|póngase|reserve|solicite|descubra|regístrese|haga)(?![A-Za-záéíóúüñ])/gi,
    },
    // Not "reserva" or "compra": in offers they are more often the nouns (su reserva, su primera compra).
    { level: "casual", markers: /(?<![A-Za-záéíóúüñ])(?:tú|te|tu|tus|ven|escríbenos|regístrate|pide|conoce)(?![A-Za-záéíóúüñ])/gi },
  ],
  ja: [
    { level: "formal", markers: /いたします|ございます|申し上げ|承って|おります|くださいませ/g },
    { level: "polite", markers: /です|ます/g },
  ],
  zh: [
    { level: "formal", markers: /您|敬请|诚邀|恭候|垂询|谨/g },
  ],
  hi: [
    { level: "formal", markers: hindiWords("कृपया|सादर|सहर्ष|प्रसन्नता|आमंत्रित") },
    { level: "polite", markers: hindiWords("आप(?:का|की|के|को|से|ने)?|करें|आएँ|आएं|मिलिए|जानें|देखें|चूकें|पाएँ|पाएं") },
    { level: "casual", markers: hindiWords("तुम(?:्हारा|्हारी|्हारे|्हें)?|करो") },
  ],
};

/**
 * The register copy is written in, read from words that mark it in its
 * language. The most formal level with a marker wins; with none, neutral.
 */
export function formalityOf(text: string, language: string): { level: Formality; signals: string[] } {
  const primary = language.toLowerCase().split(/[-_]/)[0] ?? "";
  for (const { level, markers } of REGISTERS[primary] ?? []) {
    const found = [...new Set([...withoutPlaceholders(text).matchAll(markers)].map(([marker]) => marker.trim()).filter(Boolean))];
    if (found.length) return { level, signals: found.slice(0, 3) };
  }
  return { level: "neutral", signals: [] };
}

export function measurePost(post: ComparedPost, limits: ChannelLimits): PostMeasures {
  return {
    length: measure(composeText(post), limits.graphemes),
    max: limits.maxLength,
    sentences: sentenceCount(post.caption, post.language),
    emoji: emojiCount(post.caption),
    hashtags: post.hashtags.length,
    formality: formalityOf(post.caption, post.language),
  };
}

export interface FactForms {
  fact: FactValue;
  /** By language: the value as that language's posts wrote it, or null when none of them states it. */
  forms: Record<string, string | null>;
}

/**
 * The same fact in each language: where a post cites the fact, the value the
 * claim check reads in that claim's words and finds equal to the fact's
 * ("20 %", "20%オフ", "8折"). A language whose posts keep a placeholder for
 * it, or leave it out, has none.
 */
export function factForms(facts: FactValue[], posts: ComparedPost[], languages: string[]): FactForms[] {
  const rows: FactForms[] = [];
  for (const fact of facts) {
    const mine = factValues(fact);
    const forms: Record<string, string | null> = {};
    let cited = false;
    for (const language of languages) {
      forms[language] = null;
      for (const post of posts.filter((p) => p.language === language)) {
        const claim = post.claims.find((c) => c.factId === fact.id);
        if (!claim) continue;
        cited = true;
        const match = readValues(claim.text, { language }).find((value) => mine.some((known) => sameValue(known, value)));
        forms[language] = match?.text ?? (placeholdersIn(claim.text).length ? null : claim.text);
        if (forms[language]) break;
      }
    }
    if (cited) rows.push({ fact, forms });
  }
  return rows;
}
