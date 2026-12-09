import {
  normalise,
  NUM,
  reading,
  writesDayFirst,
  number,
  reportedKind,
  weekdayOf,
  link,
  type Claim,
  type ClaimKind,
  type CopyField,
  type FoundClaim,
  type Known,
} from "@/lib/facts/verify/core";
import { enNumberWords } from "@/lib/facts/verify/en";
import { esNumberWords } from "@/lib/facts/verify/es";
import { hiNumberWords } from "@/lib/facts/verify/hi";
import { koNumberWords } from "@/lib/facts/verify/ko";
import { hanNumberWords } from "@/lib/facts/verify/zh";
import { PASSES } from "@/lib/facts/verify/passes";

export type { ClaimKind, CopyField, FoundClaim, Known } from "@/lib/facts/verify/core";
export { foldLookalikes } from "@/lib/facts/verify/core";

/**
 * The deterministic claim check run on every draft before a person reviews
 * it. Every link, percentage, amount, date, phone number and other number in
 * the copy must be backed by a fact the post cites or by a value a person
 * typed in; anything else becomes an unverified-claim flag.
 *
 * Missing a number is worse than flagging one too many, so the last pass
 * claims every digit that no specific pattern explained and checks it as a
 * plain number. The text is read as it looks, not as it is encoded: digits of
 * any script ("٥٠٪" is 50%), styled, circled and superscript digits ("⁵⁰%",
 * "㊿", "𝟓𝟎"), invisible characters inside a number or link, and lookalike
 * letters ("evil.cоm" with a Cyrillic о) are all read. So are
 * numbers written as words ("fifty percent", "half price", "삼만원", "두 가지",
 * "#FiftyPercentOff"), weekdays and months standing alone ("ends Friday",
 * "until March", "3월까지"), {{...}} tokens nobody can resolve, and text whose
 * direction controls make it show something other than what it says.
 */

/** A private-use character (U+E000) that no pattern matches, put over what a pass has already read. */
const FILLER = String.fromCharCode(0xe000);

// Direction controls reorder what follows them: after U+202E, "%05" says 5% and shows "50%", and "ur.lived" shows "devil.ru".
// The right-to-left marks only matter beside right-to-left letters, which English and Korean copy has none of.
const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
const DIRECTION_CONTROLS_AND_MARKS = /[\u200F\u061C\u202A-\u202E\u2066-\u2069]/gu;
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/** The text that direction controls reorder, from the first to the last, out to the spaces around it. */
function reordered(original: string): Claim | null {
  const controls = [...original.matchAll(RIGHT_TO_LEFT.test(original) ? DIRECTION_CONTROLS : DIRECTION_CONTROLS_AND_MARKS)];
  if (controls.length === 0) return null;
  let start = controls[0]!.index;
  let end = controls[controls.length - 1]!.index + 1;
  while (start > 0 && !/\s/.test(original[start - 1]!)) start -= 1;
  while (end < original.length && !/\s/.test(original[end]!)) end += 1;
  const text = original.slice(start, end);
  const as: ClaimKind = /[\p{L}\p{N}]\.\p{L}/u.test(text) ? "url" : /[%٪]/u.test(text) ? "percent" : /\p{Sc}/u.test(text) ? "amount" : "number";
  return { kind: "reordered", as, text, start, end };
}

/** What reading a text needs to know about its language: the language tag of the post, when known. */
export interface ReadOptions {
  language?: string;
}

function read(original: string, options: ReadOptions = {}): Claim[] {
  const saved = { ...reading };
  reading.dayFirst = writesDayFirst(options.language);
  reading.thousandMil = /^es\b/i.test(options.language ?? "");
  // Spanish writes 39.000 KRW and 12,5 %: a dot between thousands, a comma before decimals.
  reading.decimalComma = /^es\b/i.test(options.language ?? "");
  try {
    return readAs(original);
  } finally {
    Object.assign(reading, saved);
  }
}

function readAs(original: string): Claim[] {
  const { text: normal, from, to } = normalise(original);
  let text = normal;
  const claims: Claim[] = [];
  for (const { pattern, claim, exact } of PASSES) {
    let masked = "";
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (end === start) continue;
      const [first, after] = [from[start]!, to[end - 1]!];
      const written = original.slice(first, after);
      if (exact && written !== match[0]) continue;
      const detail = claim ? claim(match, written) : null;
      if (claim && !detail) continue;
      if (detail) claims.push({ ...detail, text: written, start: first, end: after });
      masked += text.slice(last, start) + FILLER.repeat(end - start);
      last = end;
    }
    text = masked + text.slice(last);
  }
  const shown = reordered(original);
  if (shown) claims.push(shown);
  return claims.sort((a, b) => a.start - b.start);
}

/**
 * The post's link field, as one link: whatever it holds is where the post sends people,
 * so it is parsed whole rather than searched for something link-like.
 */
function readLink(original: string): Claim[] {
  const written = original.trim();
  if (!written) return [];
  const start = original.indexOf(written);
  return [{ ...link(written, normalise(written).text), text: written, start, end: start + written.length }];
}

/**
 * Every claim-like token in one text, in order. Placeholder tokens for a
 * checklist field, like {{confirm:promo_end_date}}, are skipped. Any other
 * {{...}} token is returned too, as the kind its name suggests ("number" when
 * nothing fits); nothing backs it, so a caller flags it like any unbacked claim.
 */
export function extractClaims(text: string, options: ReadOptions = {}): { kind: ClaimKind; text: string; start: number; end: number }[] {
  return read(text, options).map((claim) => ({ kind: reportedKind(claim), text: claim.text, start: claim.start, end: claim.end }));
}

// ---------------------------------------------------------------- matching

interface KnownDate {
  year: number | null;
  month: number;
  day: number;
}

interface Index {
  /** Every number anywhere in the cited facts and typed values, however it is written. */
  numbers: number[];
  /** What can back an amount: amounts, the plain numbers of prices and typed values, and the facts' own values. */
  amounts: { value: number; currencies: readonly string[] | null }[];
  percents: number[];
  dates: KnownDate[];
  /** Weekdays, months and days of the month a fact or typed value names ("Mon–Sat", "until March", "until the 31st"). */
  weekdays: Set<number>;
  months: Set<number>;
  days: Set<number>;
  phones: { digits: string; international: boolean }[];
  /** Normalised links, and the hosts a bare domain may match, each with the schemes written (null for none). */
  urls: Map<string, Set<string | null>>;
  hosts: Map<string, Set<string | null>>;
  /** Units a fact or typed value takes once, in words ("same-day", "in a day", "within an hour"): each backs the copy's "one day" or "1 hour". */
  once: Set<string>;
}

/**
 * A unit taken once, in words: "same-day", "in a day", "within an hour". Only
 * these, so a rate ("24 hours a day", "$49 a month") or "the same days" backs
 * nothing.
 */
const ONCE_UNIT = /(?<![a-z])(?:(?:in|within|under)\s+(?:just\s+|only\s+)?an?|same)[\s-]+(day|night|week|month|year|hour|minute)(?![a-z])/gi;
/** The unit right after a "one" or "1" in the copy: "ready in one day", "a 1-hour class". */
const UNIT_AFTER = /^[\s-]+(day|night|week|month|year|hour|minute)s?(?![a-z])/i;

/** A "one day" whose unit a fact or typed value takes once ("same-day service"), which says the same. */
function backedOnce(claim: Claim, text: string, index: Index): boolean {
  if (claim.kind !== "number" || claim.value !== 1 || index.once.size === 0) return false;
  const unit = UNIT_AFTER.exec(text.slice(claim.end))?.[1];
  return unit !== undefined && index.once.has(unit.toLowerCase());
}

function remember(links: Map<string, Set<string | null>>, key: string, scheme: string | null) {
  links.set(key, (links.get(key) ?? new Set()).add(scheme));
}

/** Schemes differ only when both links name one: example.com/sale is https://example.com/sale, but http:// is not. */
function schemeFits(known: Set<string | null> | undefined, scheme: string | null): boolean {
  return known !== undefined && (scheme === null || known.has(null) || known.has(scheme));
}

/** Half a cent. */
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

const agree = (a: readonly string[] | null, b: readonly string[] | null) => !a || !b || a.some((currency) => b.includes(currency));

function isoDate(value: string | null): KnownDate | null {
  // By pattern, not new Date(), which would move the day with the time zone.
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
}

/**
 * Numbers a fact writes as words. A fact read as "the first three months"
 * backs copy written natively as "첫 3개월", and "세 달" backs "3 months".
 */
function numberWords(text: string): number[] {
  return [...enNumberWords(text), ...koNumberWords(text), ...esNumberWords(text), ...hanNumberWords(text), ...hiNumberWords(text)];
}

/**
 * `plain` says what a plain number in the text may back besides a number: an
 * amount in the given currencies (null for any) when the text is a price, names
 * a currency, or was typed in; nothing more otherwise, so "Valid for 30 days"
 * does not back "$30".
 */
function addText(index: Index, text: string, claims: Claim[], plain: { currencies: readonly string[] | null } | null) {
  for (const claim of claims) {
    switch (claim.kind) {
      case "url":
        if (claim.key !== null) remember(index.urls, claim.key, claim.scheme);
        if (claim.key !== null && claim.host) remember(index.hosts, claim.host, claim.scheme);
        break;
      case "percent":
        index.percents.push(claim.value);
        index.numbers.push(claim.value);
        break;
      case "amount":
        index.amounts.push({ value: claim.value, currencies: claim.currencies });
        index.numbers.push(claim.value);
        break;
      case "date":
        index.dates.push({ year: claim.year, month: claim.month, day: claim.day });
        index.numbers.push(claim.month, claim.day, ...(claim.year === null ? [] : [claim.year]));
        break;
      case "weekday":
        for (const day of claim.days) index.weekdays.add(day);
        break;
      case "month":
        for (const month of claim.months) index.months.add(month);
        index.numbers.push(...claim.months);
        break;
      case "day":
        index.days.add(claim.day);
        index.numbers.push(claim.day);
        break;
      case "number":
        if (plain) index.amounts.push({ value: claim.value, currencies: plain.currencies });
        index.numbers.push(claim.value);
        break;
      case "phone":
        // As read, since the digit runs below may run on into what follows ("555-0142 24 hours").
        index.phones.push({ digits: claim.digits, international: claim.international });
        break;
      case "token":
      case "reordered":
      case "unread":
        break;
    }
  }
  const { text: ascii } = normalise(text);
  // Every digit run as a number too, so "02-555-0142" backs a 555 and "Open 10-7" a 10 and a 7.
  for (const [raw] of ascii.matchAll(new RegExp(NUM, "g"))) index.numbers.push(number(raw));
  index.numbers.push(...numberWords(ascii));
  for (const [, unit] of ascii.matchAll(ONCE_UNIT)) index.once.add(unit!.toLowerCase());
  // Phone numbers in any layout ("02 555 0142" too), compared by their digits.
  for (const [raw] of ascii.matchAll(/\+?\(?\d[\d\s().-]*\d/g)) {
    index.phones.push({ digits: raw.replace(/\D/g, ""), international: raw.startsWith("+") });
  }
}

function buildIndex(known: Known): Index {
  const index: Index = {
    numbers: [],
    amounts: [],
    percents: [],
    dates: [],
    weekdays: new Set(),
    months: new Set(),
    days: new Set(),
    phones: [],
    urls: new Map(),
    hosts: new Map(),
    once: new Set(),
  };
  for (const fact of known.facts) {
    const currency = fact.currency ? [fact.currency.toUpperCase()] : null;
    const written = read(fact.valueText);
    const money = fact.attribute === "price" || currency !== null;
    addText(index, fact.valueText, written, money ? { currencies: currency } : null);
    const value = fact.valueNumber;
    if (value !== null) {
      index.numbers.push(value);
      // A "20% off" fact does not back "$20", a "$20" fact does not back "20%", and a
      // "30-day trial" backs neither. What the valueText shows decides; failing that,
      // a price is an amount and a discount with no currency is a percentage.
      const asAmount = written.some((claim) => claim.kind === "amount" && same(claim.value, value));
      const asPercent = written.some((claim) => claim.kind === "percent" && same(claim.value, value));
      const isAmount = currency !== null || asAmount || (fact.attribute === "price" && !asPercent);
      const isPercent = !isAmount && (asPercent || fact.attribute === "discount");
      if (isAmount) index.amounts.push({ value, currencies: currency });
      if (isPercent) index.percents.push(value);
    }
    // A count in what the fact is about backs the same count in the copy: "Dozen roses" backs "a dozen".
    const subject = normalise(fact.subject).text;
    for (const [raw] of subject.matchAll(new RegExp(NUM, "g"))) index.numbers.push(number(raw));
    index.numbers.push(...numberWords(subject));
    const day = isoDate(fact.valueDate);
    if (day) {
      index.dates.push(day);
      index.numbers.push(day.month, day.day, ...(day.year === null ? [] : [day.year]));
    }
  }
  for (const text of known.texts) addText(index, text, read(text), { currencies: null });
  return index;
}

/** The national number: without a 1 to 3 digit country code, or without the trunk 0. */
function nationalForms({ digits, international }: { digits: string; international: boolean }): string[] {
  return international ? [1, 2, 3].map((length) => digits.slice(length)) : [digits.replace(/^0/, "")];
}

function backed(claim: Claim, index: Index): boolean {
  switch (claim.kind) {
    case "url": {
      if (claim.key === null) return false;
      // A bare domain is backed by any known link to the same site; a path must match exactly.
      const bare = claim.host !== null && claim.key === claim.host;
      return schemeFits((bare ? index.hosts : index.urls).get(claim.key), claim.scheme);
    }
    case "percent":
      return index.percents.some((value) => same(value, claim.value));
    case "amount":
      return index.amounts.some((known) => same(known.value, claim.value) && agree(known.currencies, claim.currencies));
    case "date":
      return index.dates.some((known) => {
        if (known.month !== claim.month || known.day !== claim.day) return false;
        if (claim.year !== null && known.year !== claim.year) return false;
        // A weekday written beside the date must be right, when the year is known.
        const year = claim.year ?? known.year;
        return claim.weekday === null || year === null || weekdayOf(year, claim.month, claim.day) === claim.weekday;
      });
    case "weekday":
      // Each day must be one a fact names, or the weekday of a known date whose year is known.
      return claim.days.every(
        (day) =>
          index.weekdays.has(day) ||
          index.dates.some((known) => known.year !== null && weekdayOf(known.year, known.month, known.day) === day),
      );
    case "month":
      return claim.months.every((month) => index.months.has(month) || index.dates.some((known) => known.month === month));
    case "day":
      return index.days.has(claim.day) || index.dates.some((known) => known.day === claim.day);
    case "phone": {
      const mine = nationalForms(claim);
      return index.phones.some(
        (known) =>
          // The whole number, or its last digits: "555-0142" is the end of "+82 2-555-0142", but "822-5550" is no number in it.
          known.digits.endsWith(claim.digits) ||
          // +82 2-555-0142 and 02-555-0142 are one number. At least 8 digits, so a short tail is not enough.
          nationalForms(known).some((form) => form.length >= 8 && mine.includes(form)),
      );
    }
    case "number":
      return index.numbers.some((value) => same(value, claim.value));
    case "token":
    case "reordered":
    case "unread":
      return false;
  }
}

/**
 * The claims in the copy that nothing in Known backs. `language` is the
 * post's: it decides how a numeric date like "3/4" is read.
 */
export function unmatchedClaims(fields: CopyField[], known: Known, options: ReadOptions = {}): FoundClaim[] {
  const index = buildIndex(known);
  const found: FoundClaim[] = [];
  for (const { field, text } of fields) {
    for (const claim of field === "link" ? readLink(text) : read(text, options)) {
      if (!backed(claim, index) && !backedOnce(claim, text, index)) {
        found.push({ kind: reportedKind(claim), text: claim.text, field, start: claim.start, end: claim.end });
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------- for the fact checks

/** A value read from text, as the claim check reads it. */
export type ReadValue =
  | { kind: "amount"; value: number; currencies: readonly string[] | null }
  | { kind: "percent"; value: number }
  | { kind: "date"; year: number | null; month: number; day: number }
  | { kind: "phone"; digits: string; international: boolean }
  | { kind: "url"; key: string; host: string | null }
  | { kind: "number"; value: number };

/**
 * The values a text states, read exactly as copy is read: amounts, percentages,
 * full dates, phone numbers, links and plain numbers, each with where it is
 * written. Weekdays, months and days standing alone, unreadable links and
 * tokens are left out: they say too little to compare.
 */
export function readValues(text: string, options: ReadOptions = {}): (ReadValue & { text: string; start: number; end: number })[] {
  const found: (ReadValue & { text: string; start: number; end: number })[] = [];
  for (const claim of read(text, options)) {
    const at = { text: claim.text, start: claim.start, end: claim.end };
    switch (claim.kind) {
      case "amount":
        found.push({ kind: "amount", value: claim.value, currencies: claim.currencies, ...at });
        break;
      case "percent":
      case "number":
        found.push({ kind: claim.kind, value: claim.value, ...at });
        break;
      case "date":
        found.push({ kind: "date", year: claim.year, month: claim.month, day: claim.day, ...at });
        break;
      case "phone":
        found.push({ kind: "phone", digits: claim.digits, international: claim.international, ...at });
        break;
      case "url":
        if (claim.key !== null) found.push({ kind: "url", key: claim.key, host: claim.host, ...at });
        break;
      default:
        break;
    }
  }
  return found;
}

/** Whether two values read from text say the same thing. A year left out matches any; "$" matches any dollar. */
export function sameValue(a: ReadValue, b: ReadValue): boolean {
  switch (a.kind) {
    case "amount":
      return b.kind === "amount" && same(a.value, b.value) && agree(a.currencies, b.currencies);
    case "percent":
    case "number":
      return b.kind === a.kind && same(a.value, b.value);
    case "date":
      return b.kind === "date" && a.month === b.month && a.day === b.day && (a.year === null || b.year === null || a.year === b.year);
    case "phone":
      return (
        b.kind === "phone" &&
        (a.digits === b.digits || nationalForms(a).some((form) => form.length >= 8 && nationalForms(b).includes(form)))
      );
    case "url":
      return b.kind === "url" && a.key === b.key;
  }
}

/**
 * Text as the claim check reads it (every character as it looks), in lower
 * case with runs of spaces made one, and where each character came from in
 * the original. Lets a value be found in its source however it was encoded.
 */
export function foldForSearch(original: string): { text: string; from: number[]; to: number[] } {
  const normal = normalise(original);
  const folded = { text: "", from: [] as number[], to: [] as number[] };
  let space = false;
  for (let index = 0; index < normal.text.length; index++) {
    const char = normal.text[index]!;
    if (/\s/.test(char)) {
      if (space || folded.text === "") continue;
      space = true;
      folded.text += " ";
    } else {
      space = false;
      folded.text += char.toLowerCase().length === 1 ? char.toLowerCase() : char;
    }
    folded.from.push(normal.from[index]!);
    folded.to.push(normal.to[index]!);
  }
  if (folded.text.endsWith(" ")) {
    folded.text = folded.text.slice(0, -1);
    folded.from.pop();
    folded.to.pop();
  }
  return folded;
}

/**
 * Each claim in a text with its kind and, for amounts, percentages and plain
 * numbers, the value read. Approval rules use it to tell a price written as a
 * bare number ("now only 19.99") from any other number. In every content
 * language: 1,299円, 8折 and "20 %" are amounts and percentages here too.
 */
export function claimValues(text: string, options: ReadOptions = {}): { kind: ClaimKind; value: number | null }[] {
  return read(text, options).map((claim) => ({
    kind: reportedKind(claim),
    value: claim.kind === "amount" || claim.kind === "percent" || claim.kind === "number" ? claim.value : null,
  }));
}

