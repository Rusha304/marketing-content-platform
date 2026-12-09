import { detectLanguage, latinWordCounts } from "@/lib/analytics/classify";
import type { FactAttributeName, FactValue } from "@/lib/campaigns/model";
import { foldForSearch, readValues, sameValue, type ReadOptions, type ReadValue } from "@/lib/facts/verify";

/**
 * Independent checks on an extracted fact, all deterministic so they can be
 * trusted more than the model they check:
 * 1. grounding: the value is written in the text the fact was read from;
 * 2. a second reading of that text agrees (a model's, compared here in code,
 *    or a rule-based pass over amounts, percentages and dates);
 * 3. across sources: the same subject and attribute with another value
 *    elsewhere is a conflict.
 * Values are compared as the claim check reads them (lib/facts/verify.ts), so
 * "20% off" and "20 percent off" agree and "KRW 49,000" and "$39" do not.
 */

export type FactCheckStatus = "unchecked" | "agreed" | "disagreed" | "ungrounded" | "conflict";

export interface Span {
  start: number;
  end: number;
}

/** Where the value was found in its own text, or that it was not. */
export interface Grounding {
  ok: boolean;
  /** Offsets in the chunk's text, for highlighting. */
  start?: number;
  end?: number;
}

export type SecondVerdict = "agreed" | "disagreed" | "missing" | "skipped";

/** What the second reading said about the fact. */
export interface SecondReading {
  by: "model" | "rules";
  verdict: SecondVerdict;
  /** The value the second reading found instead, as written. */
  value?: string;
  /** The words it read the value from, as written in the text. */
  evidence?: string;
}

/** Stored in facts.checks. */
export interface FactChecks {
  grounding?: Grounding;
  second?: SecondReading;
  checkedAt?: string;
  /** How the source's text was read (see sourceReading), for the conflict step, which has no text to judge. */
  reading?: ReadOptions;
}

/**
 * A fact as the checks see it. `sourceId` is null for details a person
 * supplied to a campaign; `reading` is how its source writes numbers and
 * dates, when the checks found that out. `scope` is whose material its file
 * is: null for a business file, else the campaign's id (or the file's own id
 * while it waits for its campaign). Facts are only compared within one scope.
 */
export type CheckedFact = FactValue & { sourceId: string | null; reading?: ReadOptions; scope?: string | null };

// ---------------------------------------------------------------- how the source writes

/**
 * A numeric date with its year, as the claim check reads one: 25.03.2027, 25-03-2027, 25/03/2027 or
 * 25/03/27. Without the year "24/7" would count, and 27.03.25 is as often the year first.
 */
const NUMERIC_DATE = /(?<!\d)(?<!\d[./-])(\d{1,2})(?:([.-])(\d{1,2})\2\d{4}|\/(\d{1,2})\/(?:\d{4}|\d{2}))(?!\d|[./-]\d)/g;
/**
 * Amounts only a decimal comma explains: 1.299,99, and 39,99 USD, 39,99 € or 12,5 %;
 * and a dot between thousands before a currency with no cents (39.000 KRW), which
 * cannot be 39 won in any language.
 */
const DECIMAL_COMMA =
  /(?<![\d.,])(?:\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2}(?=\s?(?:[A-Z]{3}(?![A-Za-z])|€|%))|\d{1,3}(?:\.\d{3})+(?=\s?(?:KRW|JPY|CLP|PYG|VND|IDR|COP)(?![A-Za-z])))(?![\d.,]?\d)/u;
/** The tags sourceReading gives, the only ones read back from a stored check. */
const READINGS = new Set(["es", "hi", "en-GB"]);

/**
 * How the source writes numbers and numeric dates, judged from its own words
 * and never from the fact being checked: a fact may not decide how its own
 * text is read, or an English "1.500 USD" filed as 1500 would vouch for itself.
 * Spanish writes 39.000 KRW, 39,99 USD and 03/04/2027 for the 3rd of April,
 * and Hindi puts the day first too. A numeric date that can only be day first
 * (25/03/2027) shows the source's other dates are, whatever its language
 * ("en-GB" stands for that: English numbers, the day first). Anything less
 * clear is read the English way.
 */
export function sourceReading(text: string): ReadOptions {
  const language = detectLanguage(text);
  if (language === "hi") return { language };
  // Korean, Japanese and Chinese write the month first, and their short dates put the year first (27.03.25).
  if (language === "ko" || language === "ja" || language === "zh-Hans") return {};
  if (language === "es" || language === null) {
    // One "la" may be a place name in English ("La Jolla"); Spanish text has more than one such word,
    // and capitalised ones inside a sentence are names ("Los Angeles"), so they do not count.
    const { spanish, english } = latinWordCounts(text, { names: false });
    if ((language === "es" && spanish >= english + 2) || DECIMAL_COMMA.test(text)) return { language: "es" };
  }
  let dayFirst = false;
  let monthFirst = false;
  for (const match of text.matchAll(NUMERIC_DATE)) {
    const [first, second] = [Number(match[1]), Number(match[3] ?? match[4])];
    if (first > 12 && first <= 31 && second >= 1 && second <= 12) dayFirst = true;
    if (second > 12 && second <= 31 && first >= 1 && first <= 12) monthFirst = true;
  }
  return dayFirst && !monthFirst ? { language: "en-GB" } : {};
}

/** The reading a stored check recorded, if it is one sourceReading gives. */
export function storedReading(checks: FactChecks | null | undefined): ReadOptions | undefined {
  const language = checks?.reading?.language;
  return typeof language === "string" && READINGS.has(language) ? { language } : undefined;
}

// ---------------------------------------------------------------- reading

/** The attributes whose value is a price, a discount or a date: the second reading must find the same one. */
const VALUE_KIND: Partial<Record<FactAttributeName, ReadValue["kind"][]>> = {
  price: ["amount"],
  discount: ["percent"],
  promo_start_date: ["date"],
  promo_end_date: ["date"],
  contact: ["phone", "url"],
};

/**
 * What the fact states: its value as written, plus the number, currency and
 * date it was filed with when the words do not state exactly those (a filed
 * €39 beside a written "$39", or a filed 2027-03-31 beside "March 31"), so a
 * check of the words alone cannot vouch for a filed value they do not give.
 * A written date without a year takes the filed year, so the year is compared too.
 * `reading` is how the fact's source writes (sourceReading); English when unknown.
 */
export function factValues(
  fact: Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">,
  reading: ReadOptions = {},
): ReadValue[] {
  // Where each value is written does not matter here; ReadValue leaves it out.
  const values: ReadValue[] = [...readValues(fact.valueText, reading)];
  if (fact.valueNumber !== null && Number.isFinite(fact.valueNumber)) {
    const n = fact.valueNumber;
    const filed: ReadValue =
      fact.attribute === "price" || fact.currency
        ? { kind: "amount", value: n, currencies: fact.currency ? [fact.currency] : null }
        : fact.attribute === "discount"
          ? { kind: "percent", value: n }
          : { kind: "number", value: n };
    if (!values.some((value) => sameValue(filed, value))) values.push(filed);
  }
  const date = fact.valueDate ? /^(\d{4})-(\d{2})-(\d{2})/.exec(fact.valueDate) : null;
  if (date) {
    const filed = { kind: "date" as const, year: Number(date[1]), month: Number(date[2]), day: Number(date[3]) };
    let written = false;
    values.forEach((value, i) => {
      if (value.kind !== "date" || value.month !== filed.month || value.day !== filed.day) return;
      if (value.year === null) values[i] = filed;
      if (value.year === null || value.year === filed.year) written = true;
    });
    if (!written) values.push(filed);
  }
  return values;
}

/** Whether the fact states an amount, a percentage or a date, whatever its attribute: such a fact waits for a person. */
export function statesMoneyOrDate(fact: Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">): boolean {
  return factValues(fact).some((value) => value.kind === "amount" || value.kind === "percent" || value.kind === "date");
}

/** The values that decide whether two facts agree: those of the attribute's kind when it has one, else all. */
function decisive(
  fact: Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">,
  reading: ReadOptions = {},
): ReadValue[] {
  const all = factValues(fact, reading);
  const kinds = fact.valueDate ? ["date"] : VALUE_KIND[fact.attribute];
  if (!kinds) return all;
  const typed = all.filter((value) => kinds.includes(value.kind));
  return typed.length ? typed : all;
}

const covers = (a: ReadValue[], b: ReadValue[]) => a.every((value) => b.some((other) => sameValue(value, other)));

// ---------------------------------------------------------------- comparing

/** Lower case, as it looks, without punctuation, for comparing subjects and plain wording. */
function plain(text: string): string {
  return foldForSearch(text)
    .text.replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bigrams(text: string): Map<string, number> {
  const grams = new Map<string, number>();
  const chars = [...text];
  for (let i = 0; i + 1 < chars.length; i++) {
    const gram = chars[i]! + chars[i + 1]!;
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

function dice(a: string, b: string): number {
  if (a === b) return 1;
  const left = bigrams(a);
  const right = bigrams(b);
  let total = 0;
  for (const count of left.values()) total += count;
  for (const count of right.values()) total += count;
  if (total === 0) return 0;
  let shared = 0;
  for (const [gram, count] of left) shared += Math.min(count, right.get(gram) ?? 0);
  return (2 * shared) / total;
}

/**
 * How alike two subjects are, from 0 to 1: the share of character pairs they
 * have in common (works the same for Korean or Japanese as for English). A
 * subject of two words or more that the other repeats in full ("Pro plan" in
 * "Pro plan monthly price") counts as 0.85, so two readings that name the same
 * thing at different lengths still match.
 */
export function subjectSimilarity(a: string, b: string): number {
  return plainSimilarity(plain(a), plain(b));
}

function plainSimilarity(left: string, right: string): number {
  if (!left || !right) return 0;
  const score = dice(left, right);
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  const words = shorter.split(" ");
  const contained = words.length >= 2 && ` ${longer} `.includes(` ${shorter} `);
  return contained ? Math.max(score, 0.85) : score;
}

export const SAME_SUBJECT = 0.8;

/** What a promotion replaces: one value at a time, so the campaign's own is the one that counts. */
const CAMPAIGN_WINS = new Set(["price", "discount", "promo_start_date", "promo_end_date", "hours"]);

/**
 * A campaign's own details beat the business files'. The business facts that
 * say the same thing as one of the campaign's own (same attribute, a subject
 * at least SAME_SUBJECT alike) are left out of that campaign: its flyer's
 * "Latte $3.50" is used, the menu's "Latte $4" is not. Returns their ids.
 */
export function overriddenByCampaign(facts: { id: string; subject: string; attribute: string; own: boolean }[]): Set<string> {
  const own = facts
    .filter((fact) => fact.own && CAMPAIGN_WINS.has(fact.attribute))
    .map((fact) => ({ attribute: fact.attribute, subject: plain(fact.subject) }));
  const left = new Set<string>();
  if (own.length === 0) return left;
  for (const fact of facts) {
    if (fact.own || !CAMPAIGN_WINS.has(fact.attribute)) continue;
    const subject = plain(fact.subject);
    if (own.some((mine) => mine.attribute === fact.attribute && plainSimilarity(mine.subject, subject) >= SAME_SUBJECT)) left.add(fact.id);
  }
  return left;
}

/**
 * Whether two facts state the same value. Facts whose values the claim check
 * can read are compared by those values, so wording does not matter; plain
 * wording ("Hand-made in Seoul") must read alike. `reading` is how the text
 * both were read from writes, when they share one.
 */
export function sameFactValue(
  a: Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">,
  b: Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">,
  reading: ReadOptions = {},
): boolean {
  return sameValues(decisive(a, reading), decisive(b, reading), a.valueText, b.valueText, isWording(a) || isWording(b));
}

/** A feature, terms, hours, a location or anything else that is said in words rather than as one value. */
const isWording = (fact: Pick<FactValue, "attribute" | "valueDate">) => !fact.valueDate && !VALUE_KIND[fact.attribute];

/**
 * Words that turn a statement around, in each content language: "not",
 * "non-", "un-limited", 안/못/없, ない/ません, 不/無/非/没/无/未, sin, नहीं.
 * Matched loosely: a false match only makes two facts differ, which waits for a person.
 */
const NEGATION =
  /(?<!\p{L})(?:not|no|non|never|without|none|nothing|cannot|excluding|except|sin|nunca|ning[uú]n[oa]?|नहीं|बिना|न)(?!\p{L})|n['’]t(?!\p{L})|(?<!\p{L})un(?=\p{L})|않|못|없|안\s|불가|아니|ない|ません|不|無|非|没|无|未/iu;
const negated = (text: string) => NEGATION.test(foldForSearch(text).text);

/** The word after each number ("30 days", "30일"): "within 30 days" and "within 30 minutes" state different things. */
function unitWords(text: string): string {
  return [...plain(text).matchAll(/\d+(?:\s\d+)*\s*(\p{L}+)?/gu)].map((match) => match[1] ?? "").join("|");
}

function sameValues(left: ReadValue[], right: ReadValue[], leftText: string, rightText: string, wording: boolean): boolean {
  if (wording) {
    // For something said in words, equal numbers are not enough: "Not refundable within 30 days" is not
    // "Refundable within 30 days", nor "30 minutes" "30 days", and the wording itself must read alike.
    if (negated(leftText) !== negated(rightText) || unitWords(leftText) !== unitWords(rightText)) return false;
    if (dice(plain(leftText), plain(rightText)) < SAME_SUBJECT) return false;
  }
  if (left.length && right.length) return covers(left, right) && covers(right, left);
  if (left.length || right.length) return false;
  return wording || dice(plain(leftText), plain(rightText)) >= SAME_SUBJECT;
}

/** Whether the fact has a value that can be compared exactly (an amount, a date, a phone number...). */
export function hasComparableValue(
  fact: Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">,
  reading: ReadOptions = {},
): boolean {
  return decisive(fact, reading).length > 0;
}

// ---------------------------------------------------------------- 1. grounding

/** Where `needle` is written in `text`, read as it looks and in any case, or null. */
export function locate(needle: string, text: string): Span | null {
  const want = foldForSearch(needle).text;
  if (!want) return null;
  const hay = foldForSearch(text);
  const at = hay.text.indexOf(want);
  if (at < 0) return null;
  return { start: hay.from[at]!, end: hay.to[at + want.length - 1]! };
}

/**
 * The fact's value is in the text it was read from: written as is, or every
 * value it states (an amount, a date...) is written there. Both are read the
 * way the text writes numbers and dates.
 */
export function ground(
  fact: Pick<FactValue, "attribute" | "valueText" | "valueNumber" | "currency" | "valueDate">,
  text: string,
  reading: ReadOptions = sourceReading(text),
): Grounding {
  const written = locate(fact.valueText, text);
  if (written) return { ok: true, ...written };
  const mine = readValues(fact.valueText, reading);
  if (mine.length === 0) return { ok: false };
  const there = readValues(text, reading);
  const matches = mine.map((value) => there.find((other) => sameValue(value, other)));
  if (matches.some((match) => !match)) return { ok: false };
  const first = matches[0]!;
  return { ok: true, start: first.start, end: first.end };
}

// ---------------------------------------------------------------- 2. the second reading

/** A fact as a second, independent reading wrote it, with the words it read it from. */
export interface SecondFact {
  subject: string;
  attribute: FactAttributeName;
  valueText: string;
  valueNumber: number | null;
  currency: string | null;
  valueDate: string | null;
  evidence: string;
}

/**
 * Compares a model's second reading with the fact, in code. Only second facts
 * whose evidence and value are really in the text count: a model may not vouch
 * with words it made up. Agreement needs a subject at least 0.8 alike, the same
 * attribute and the same value.
 */
export function compareSecondReading(fact: FactValue, second: SecondFact[], text: string): SecondReading {
  const reading = sourceReading(text);
  const honest = second.filter((other) => locate(other.evidence, text) && ground(other, text, reading).ok);
  const scored = honest
    .filter((other) => other.attribute === fact.attribute)
    .map((other) => ({ other, score: subjectSimilarity(other.subject, fact.subject) }))
    .filter(({ score }) => score >= SAME_SUBJECT);
  // Only the readings of the most alike subject decide: a similar but different subject ("Pro plan" beside
  // "Pro plan for teams") that happens to agree must not outvote the closest one.
  const best = Math.max(...scored.map(({ score }) => score));
  const candidates = scored.filter(({ score }) => score >= best - 1e-9).map(({ other }) => other);
  const agreeing = candidates.find((other) => sameFactValue(fact, other, reading));
  if (agreeing) return { by: "model", verdict: "agreed", evidence: agreeing.evidence.slice(0, 300) };
  const differing = candidates[0];
  if (differing) {
    return { by: "model", verdict: "disagreed", value: differing.valueText.slice(0, 300), evidence: differing.evidence.slice(0, 300) };
  }
  return { by: "model", verdict: "missing" };
}

/** The sentence around a span: from the end of the previous sentence to the end of this one. */
function sentenceAround(text: string, span: Span): Span {
  const breaks = /[.!?。！？](?=\s|$)|\n/g;
  let start = 0;
  let end = text.length;
  for (const match of text.matchAll(breaks)) {
    const at = match.index + match[0].length;
    if (at <= span.start) start = at;
    else if (match.index >= span.end) {
      end = at;
      break;
    }
  }
  return { start, end };
}

const sameKind = (kinds: ReadValue["kind"][]) => (value: ReadValue) => kinds.includes(value.kind);

/**
 * The rule-based second reading, used offline and whenever the model's
 * allowance is spent. It reads the sentence the value is written in and
 * checks the value is the one the sentence states: one amount for a price,
 * one percentage for a discount, the last date for an end date and the first
 * for a start. A sentence that states two different prices ("KRW 49,000,
 * shown as $39 abroad") disagrees, because a reader cannot tell which one the
 * fact means. Attributes without such a value cannot be checked this way.
 */
export function ruleBasedReading(fact: FactValue, text: string): SecondReading {
  const kinds = fact.valueDate ? (["date"] as ReadValue["kind"][]) : VALUE_KIND[fact.attribute];
  if (!kinds) return { by: "rules", verdict: "skipped" };
  // Judged from the whole text: one sentence may hold too few words to tell.
  const reading = sourceReading(text);
  const mine = factValues(fact, reading).filter(sameKind(kinds));
  if (mine.length === 0) return { by: "rules", verdict: "skipped" };
  const where = ground(fact, text, reading);
  if (!where.ok || where.start === undefined || where.end === undefined) return { by: "rules", verdict: "missing" };
  const sentence = sentenceAround(text, { start: where.start, end: where.end });
  const words = text.slice(sentence.start, sentence.end).trim();
  const evidence = words.slice(0, 300);
  const stated = readValues(text.slice(sentence.start, sentence.end), reading).filter(sameKind(kinds));
  if (stated.length === 0) return { by: "rules", verdict: "missing" };

  if (kinds.includes("date")) {
    const dates = withYears(stated.filter((value) => value.kind === "date"));
    const sorted = [...dates].sort((a, b) => a.order - b.order);
    const expected =
      fact.attribute === "promo_end_date" ? sorted.at(-1) : fact.attribute === "promo_start_date" ? sorted[0] : undefined;
    const ok = expected
      ? mine.some((value) => sameValue(value, expected.resolved))
      : mine.some((value) => dates.some((date) => sameValue(value, date.resolved)));
    if (ok) return { by: "rules", verdict: "agreed", evidence };
    const found = expected ?? dates[0];
    return { by: "rules", verdict: "disagreed", value: found?.value.text, evidence };
  }

  // Every value the fact states must be stated here, and nothing else of the same kind: two prices, or two
  // phone numbers, in one sentence leave a reader unable to tell which one the fact means.
  const matching = stated.filter((value) => mine.some((known) => sameValue(known, value)));
  const kindsMatched = new Set(matching.map((value) => value.kind));
  const extra = stated.find((value) => !matching.includes(value) && (kindsMatched.size === 0 || kindsMatched.has(value.kind)));
  if (matching.length > 0 && covers(mine, matching) && !extra) return { by: "rules", verdict: "agreed", evidence };
  return { by: "rules", verdict: "disagreed", value: extra?.text, evidence };
}

type WrittenDate = Extract<ReturnType<typeof readValues>[number], { kind: "date" }>;

/**
 * The dates of one sentence with the years they are meant in. A date written
 * without one takes the year of the nearest dated date (the year before when
 * it comes earlier in the text but later in the calendar, the year after in
 * the opposite case: "December 20 to January 5, 2027"). With no year anywhere,
 * a date that falls before the one written ahead of it is in the next year.
 */
function withYears(dates: WrittenDate[]): { value: WrittenDate; resolved: ReadValue; order: number }[] {
  const day = (date: WrittenDate) => date.month * 100 + date.day;
  const anyYear = dates.some((date) => date.year !== null);
  let walking = 0;
  let previous = -1;
  return dates.map((date, i) => {
    let year = date.year;
    if (year === null && anyYear) {
      const after = dates.slice(i + 1).find((other) => other.year !== null);
      const before = [...dates.slice(0, i)].reverse().find((other) => other.year !== null);
      if (after) year = after.year! - (day(date) > day(after) ? 1 : 0);
      else if (before) year = before.year! + (day(date) < day(before) ? 1 : 0);
    } else if (year === null) {
      if (day(date) < previous) walking += 1;
      previous = day(date);
    }
    const order = (year ?? walking) * 10_000 + day(date);
    return { value: date, resolved: { kind: "date", year, month: date.month, day: date.day }, order };
  });
}

// ---------------------------------------------------------------- 3. across sources

/**
 * Whose material a source is, for the conflict step: null for a business
 * file, the campaign's id for a campaign's own file, and the file's own id
 * while it waits for its campaign (so it clashes with nothing yet).
 */
export function scopeOf(source: { id: string; campaign_id: string | null; pending_campaign: boolean }): string | null {
  if (source.campaign_id) return source.campaign_id;
  return source.pending_campaign ? `pending:${source.id}` : null;
}

export interface ConflictGroup {
  attribute: FactAttributeName;
  /** The subject most of the facts use. */
  subject: string;
  factIds: string[];
}

/**
 * Groups of facts from different sources about the same subject and attribute
 * (subjects at least 0.8 alike) that state different values. Only facts whose
 * value can be compared exactly take part: two wordings of a feature are not
 * a conflict. A group is a conflict when two of its facts from different
 * sources disagree; every fact in it is listed. Each fact is read the way
 * its own source writes, so "39.000 KRW" from a Spanish page and "KRW 39,000"
 * from an English one agree.
 *
 * Facts are compared only within one scope: business files with business
 * files, one campaign's files with that campaign's. Two campaigns never clash,
 * and a campaign's own file beats a business file rather than clashing with
 * it (a post may say "was $4, now $3.50").
 */
export function findConflicts(facts: CheckedFact[]): ConflictGroup[] {
  const groups: ConflictGroup[] = [];
  const byAttribute = new Map<string, { attribute: FactAttributeName; list: CheckedFact[] }>();
  for (const fact of facts) {
    if (!fact.sourceId || !hasComparableValue(fact, fact.reading)) continue;
    const key = `${fact.scope ?? ""} ${fact.attribute}`;
    const entry = byAttribute.get(key) ?? { attribute: fact.attribute, list: [] };
    entry.list.push(fact);
    byAttribute.set(key, entry);
  }
  for (const { attribute, list } of byAttribute.values()) {
    // Read once: folding and reading values are the slow part.
    const subjects = list.map((fact) => plain(fact.subject));
    const values = list.map((fact) => decisive(fact, fact.reading));
    const parent = list.map((_, i) => i);
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (plainSimilarity(subjects[i]!, subjects[j]!) >= SAME_SUBJECT) parent[root(i)] = root(j);
      }
    }
    const clusters = new Map<number, number[]>();
    list.forEach((_, i) => clusters.set(root(i), [...(clusters.get(root(i)) ?? []), i]));
    for (const indexes of clusters.values()) {
      const members = indexes.map((i) => list[i]!);
      const disagree = indexes.some((a, n) =>
        indexes
          .slice(n + 1)
          .some(
            (b) =>
              list[a]!.sourceId !== list[b]!.sourceId &&
              !sameValues(values[a]!, values[b]!, list[a]!.valueText, list[b]!.valueText, isWording(list[a]!) || isWording(list[b]!)),
          ),
      );
      if (!disagree) continue;
      const counts = new Map<string, number>();
      for (const fact of members) counts.set(fact.subject, (counts.get(fact.subject) ?? 0) + 1);
      const subject = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
      groups.push({ attribute, subject, factIds: members.map((fact) => fact.id).sort() });
    }
  }
  return groups;
}

// ---------------------------------------------------------------- the result

/**
 * The status the facts list shows, by a fixed precedence: a conflict between
 * sources, then a value not found in its text, then what the second reading
 * said. A reading that could not check the fact leaves it unchecked.
 */
export function checkStatus(checks: FactChecks, inConflict: boolean): FactCheckStatus {
  if (inConflict) return "conflict";
  if (!checks.grounding) return "unchecked";
  if (!checks.grounding.ok) return "ungrounded";
  switch (checks.second?.verdict) {
    case "agreed":
      return "agreed";
    case "disagreed":
    case "missing":
      return "disagreed";
    default:
      return "unchecked";
  }
}

/** Prices, discounts and dates always wait for a person; so does any fact the checks did not agree on. Mirrors facts.needs_person. */
export function needsPerson(fact: Pick<FactValue, "attribute" | "currency" | "valueDate">, status: FactCheckStatus): boolean {
  return (
    ["price", "discount", "promo_start_date", "promo_end_date"].includes(fact.attribute) ||
    fact.valueDate !== null ||
    fact.currency !== null ||
    status !== "agreed"
  );
}
