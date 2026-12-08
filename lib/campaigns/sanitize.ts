import type { CampaignDraft, PostDraft } from "@/lib/ai/schemas";
import { defaultTemplate, TEMPLATE_KEYS, type FactValue, type TemplateKey } from "@/lib/campaigns/model";
import type { GenerationContext } from "@/lib/campaigns/context";
import { factValues } from "@/lib/facts/crosscheck";
import { foldForSearch, readValues, sameValue, type ReadValue } from "@/lib/facts/verify";

/**
 * A model's answer is untrusted: it may cite facts or assets it was never
 * offered, name a template that does not exist, or ask for a carousel the
 * channel cannot take. Whatever does not check out is dropped or replaced
 * with a safe default before anything is saved.
 */
export function sanitizePost(post: PostDraft, context: GenerationContext, language: string): PostDraft {
  const factIds = new Set(context.facts.map((fact) => fact.id));
  const assetIds = new Set(context.assets.map((asset) => asset.id));
  const limits = context.limits[post.channel];

  const slides = post.slides ?? [];
  const carousel =
    post.format === "carousel" &&
    limits.carousel !== null &&
    slides.length >= limits.carousel.min &&
    slides.length <= limits.carousel.max;
  const format = carousel ? "carousel" : "single";
  const assetId = post.assetId && assetIds.has(post.assetId) ? post.assetId : null;
  const templateKey: TemplateKey =
    format === "carousel"
      ? "carousel"
      : (TEMPLATE_KEYS as readonly string[]).includes(post.templateKey) && post.templateKey !== "carousel"
        ? (post.templateKey as TemplateKey)
        : defaultTemplate(format, assetId !== null);

  // Letters, digits and underscores only: no spaces, line breaks, control or
  // direction characters, which would break the tag or hide text.
  const hashtags = [
    ...new Set(post.hashtags.map((tag) => tag.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_]/gu, "")).filter(Boolean)),
  ].slice(0, limits.maxHashtags);

  return {
    ...post,
    language,
    format,
    slides: carousel ? slides : undefined,
    link: post.link || null,
    hashtags,
    claims: post.claims.map((claim) => ({ ...claim, factId: claim.factId && factIds.has(claim.factId) ? claim.factId : null })),
    templateKey,
    assetId,
  };
}

export function sanitizeBrief(brief: CampaignDraft["brief"], context: GenerationContext): CampaignDraft["brief"] {
  const sources = new Set(context.facts.map((fact) => fact.sourceId).filter((id): id is string => id !== null));
  return { ...brief, sourcesUsed: [...new Set(brief.sourcesUsed.filter((id) => sources.has(id)))] };
}

// ---------------------------------------------------------------- what the writer reads

/** What stands in for a detail the owner left out, in text the writer reads. */
export const LEFT_OUT = "[left out]";

/** Written values shorter than this ("Yes", "Free") would blank out ordinary words, so only their values are matched. */
const MIN_PHRASE = 4;
/** A value written shorter than this must stand as its own word ("Gold" not in "Golden"); a longer one is matched as it is. */
const WHOLE_WORD_BELOW = 12;
/** Letters and digits of scripts that put spaces between words; Korean and Chinese text runs particles straight on. */
const SPACED_WORD = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}]/u;

type LeftOutFact = Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">;

/** Takes what the owner left out of the posts out of what the writer reads. */
export interface LeftOut {
  /** The text with every left-out value and wording replaced by LEFT_OUT. */
  hide(text: string): string;
  /** Whether a fact states a value the owner left out (a kept fact can repeat one). */
  states(fact: LeftOutFact): boolean;
}

/**
 * Takes the facts the owner left out of the posts out of text the writer will
 * read (source excerpts, notes, the form's words), so the writer is never
 * handed what it must not say. Each is replaced with LEFT_OUT wherever it is
 * written: by value, read the way the post check reads copy (so "USD 34.99"
 * goes as well as "$34.99", and nothing the check would flag stays), and by
 * the fact's own words, however they are spaced, cased or broken across lines.
 * A paraphrase cannot be found this way; the writer is also told what was
 * left out, and the check and the reviewer still look at the finished post.
 *
 * Never give `hide` text that carries ids or links: an id reads as numbers.
 * `languages` are the campaign's, so dates and numbers in the material are
 * also read the way those readers write them (3/4 as 3 April).
 */
export function leftOut(excluded: readonly LeftOutFact[], languages: readonly string[] = []): LeftOut {
  if (excluded.length === 0) return { hide: (text) => text, states: () => false };
  const values: ReadValue[] = excluded.flatMap((fact) => factValues(fact));
  const phrases = [
    ...new Set(excluded.map((fact) => foldForSearch(fact.valueText).text).filter((phrase) => phrase.length >= MIN_PHRASE)),
  ];
  const readings = [undefined, ...new Set(languages)];
  const hide = (text: string) => {
    if (!text.trim()) return text;
    const spans: [number, number][] = [];
    for (const language of readings) {
      for (const found of readValues(text, { language })) {
        if (values.some((value) => sameValue(value, found))) spans.push([found.start, found.end]);
      }
    }
    if (phrases.length) {
      const folded = foldForSearch(text);
      for (const phrase of phrases) {
        for (let at = folded.text.indexOf(phrase); at !== -1; at = folded.text.indexOf(phrase, at + 1)) {
          const end = at + phrase.length;
          if (phrase.length < WHOLE_WORD_BELOW && !standsAlone(folded.text, at, end)) continue;
          spans.push([folded.from[at]!, folded.to[end - 1]!]);
        }
      }
    }
    return blank(text, spans);
  };
  const states = (fact: LeftOutFact) =>
    factValues(fact).some((mine) => values.some((value) => sameValue(value, mine))) || hide(fact.valueText) !== fact.valueText;
  return { hide, states };
}

/** Whether text[start, end) is not part of a longer word: no letter or digit runs on at either end. */
function standsAlone(text: string, start: number, end: number): boolean {
  const runsOn = (inside: string | undefined, outside: string | undefined) =>
    inside !== undefined && outside !== undefined && SPACED_WORD.test(inside) && SPACED_WORD.test(outside);
  return !runsOn(text[start], text[start - 1]) && !runsOn(text[end - 1], text[end]);
}

/** The text with each span (overlapping or touching ones as one) replaced by LEFT_OUT. */
function blank(text: string, spans: [number, number][]): string {
  if (spans.length === 0) return text;
  const merged: [number, number][] = [];
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  let out = "";
  let at = 0;
  for (const [start, end] of merged) {
    out += text.slice(at, start) + LEFT_OUT;
    at = end;
  }
  return out + text.slice(at);
}
