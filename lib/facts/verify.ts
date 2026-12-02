import type { FactValue } from "@/lib/campaigns/model";

/**
 * The deterministic claim check run on every draft before a person reviews
 * it. Every link, percentage, amount, date, phone number and other number in
 * the copy must be backed by a fact the post cites or by a value a person
 * typed in; anything else becomes an unverified-claim flag.
 *
 * Missing a number is worse than flagging one too many, so the last pass
 * claims every digit that no specific pattern explained and checks it as a
 * plain number.
 */

export type ClaimKind = "url" | "percent" | "amount" | "date" | "phone" | "number";

export interface CopyField {
  field: "headline" | "caption" | "cta" | "slide" | "hashtag" | "link";
  text: string;
}

export interface Known {
  /** The facts the post cites. Only these back a claim. */
  facts: FactValue[];
  /** Values a person supplied: the campaign's target link, key message and name, and values typed in to resolve flags. */
  texts: string[];
}

export interface FoundClaim {
  kind: ClaimKind;
  text: string;
  field: CopyField["field"];
  start: number;
  end: number;
}

/** What a claim says, read from its text. */
type Detail =
  // `host` is null for an email address, which must appear as written. `scheme` is null when none is written.
  | { kind: "url"; key: string; host: string | null; scheme: string | null }
  | { kind: "percent"; value: number }
  // `currencies` is null when the text names none; "$" could be one of several dollars.
  | { kind: "amount"; value: number; currencies: readonly string[] | null }
  // `weekday` (0 is Sunday) is the one written beside the date: "(수)", "Wed,".
  | { kind: "date"; year: number | null; month: number; day: number; weekday: number | null }
  | { kind: "phone"; digits: string; international: boolean }
  | { kind: "number"; value: number };

type Claim = Detail & { text: string; start: number; end: number };

// ---------------------------------------------------------------- patterns

/** A number as written: "39", "39.99", "39,000", "1,234.5". */
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;

/** Not inside a number ("1,25", "3.5"). A dot or comma alone may come before one: "Wait...25%". */
const NUMBER_START = String.raw`(?<!\d)(?<!\d[.,])`;

/** "10k", "$1.5M", "3 million". Lower-case "m" is left out: it is usually minutes or metres. */
const SCALE = String.raw`\s?(?:[Tt]housand|[Mm]illion|[Bb]illion)(?![A-Za-z])|(?:bn|[kKMB])(?![A-Za-z])`;
const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/** Korean magnitudes: "3만", "3만 9천", "1.5만", "1억 2천만". */
const KO_COMPOUND = String.raw`(?:${NUM})\s?[백천만억]+(?:\s?(?:${NUM})\s?[백천만억]+)*`;

const DOLLARS = ["USD", "CAD", "AUD", "NZD", "HKD", "SGD", "TWD", "MXN"];

/** Symbols Intl.NumberFormat writes in English and Korean copy. */
const SYMBOLS: Record<string, readonly string[]> = {
  "US$": ["USD"],
  "CA$": ["CAD"],
  "C$": ["CAD"],
  "AU$": ["AUD"],
  "A$": ["AUD"],
  "NZ$": ["NZD"],
  "HK$": ["HKD"],
  "S$": ["SGD"],
  "NT$": ["TWD"],
  "MX$": ["MXN"],
  "JP¥": ["JPY"],
  "CN¥": ["CNY"],
  "$": DOLLARS,
  "¥": ["JPY", "CNY"],
  "€": ["EUR"],
  "£": ["GBP"],
  "₩": ["KRW"],
  "₹": ["INR"],
  "฿": ["THB"],
  "₫": ["VND"],
};

/** A fixed list, not any three capitals: "TOP 10" and "ALL 3" are not money. */
const CODES = ["USD", "KRW", "EUR", "GBP", "JPY", "CNY", "CAD", "AUD", "NZD", "HKD", "SGD", "CHF", "INR", "TWD", "THB", "VND", "MXN", "BRL"];

/** Korean currency words, written after the number ("39,000원", "39달러"). */
const KO_CURRENCIES: Record<string, readonly string[]> = {
  원: ["KRW"],
  달러: DOLLARS,
  불: DOLLARS,
  유로: ["EUR"],
  엔: ["JPY"],
  파운드: ["GBP"],
  위안: ["CNY"],
};
// Loanwords that start with one of them: 원데이 (one-day), 원피스, 불가 (not allowed), 엔진.
const KO_CURRENCY = "원(?!데이|룸|피스|두)|달러|불(?!가|편|만|법|량)|유로|엔(?!진|터|딩)|파운드|위안";

/** English currency words, so "20 dollars" is held to a price and not read as a plain 20. */
const EN_CURRENCIES: Record<string, readonly string[]> = {
  dollar: DOLLARS,
  euro: ["EUR"],
  pound: ["GBP"],
  won: ["KRW"],
  yen: ["JPY"],
  yuan: ["CNY"],
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Longest first, so "US$" wins over "$".
const alternatives = (words: string[]) => [...words].sort((a, b) => b.length - a.length).map(escape).join("|");

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAME = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])\.?`;
const WEEKDAYS_EN = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY_EN = String.raw`(?:(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)(?![a-z])\.?,?\s+)?`;
const WEEKDAYS_KO = "일월화수목금토";
const WEEKDAY_KO = String.raw`(?:\s?\(([일월화수목금토])(?:요일)?\))?`;
const ORDINAL = String.raw`(?:(?:st|nd|rd|th)(?![a-z]))?`;
const YEAR_AFTER = String.raw`(?:,?\s+((?:19|20|21)\d{2})(?!\d))?`;

// URL characters, ASCII only so a Korean particle after a link ("example.com에서")
// is not read as part of it. A link never ends on punctuation that closes a sentence.
const URL_CHAR = String.raw`[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]`;
const URL_END = String.raw`[A-Za-z0-9\-_~/#=&%+]`;
const URL_REST = String.raw`(?:${URL_CHAR}*${URL_END})?`;
const DOMAIN = String.raw`(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+([A-Za-z]{2,24})(?![A-Za-z0-9-])`;

/** A bare domain without a path counts as a link only with one of these endings ("e.g." and "St.Louis" do not). */
const COMMON_TLDS = new Set(
  "com net org edu gov io co ai app dev shop store info biz me kr us uk jp cn de fr ca au eu xyz online site tech ly".split(" "),
);

// ---------------------------------------------------------------- reading values

const number = (raw: string) => Number(raw.replace(/,/g, ""));
const scale = (raw: string | undefined) => (raw ? (SCALES[raw.trim().toLowerCase()] ?? 1) : 1);

/** "3만 9천" is 39,000 and "1억 2천만" is 120,000,000: 백 and 천 build a group that 만 or 억 multiplies. */
function koreanValue(text: string): number {
  let total = 0;
  let group = 0;
  let current = 0;
  for (const [, digits, unit] of text.matchAll(/(\d[\d,]*(?:\.\d+)?)|([백천만억])/g)) {
    if (digits) {
      current = number(digits);
    } else if (unit === "백" || unit === "천") {
      group += (current || 1) * (unit === "백" ? 100 : 1000);
      current = 0;
    } else {
      total += (group + current || 1) * (unit === "만" ? 1e4 : 1e8);
      group = 0;
      current = 0;
    }
  }
  return total + group + current;
}

function daysIn(month: number, year: number | null): number {
  // Without a year, 29 February may still be meant.
  if (month === 2) return year === null || (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

const weekdayOf = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day)).getUTCDay();

/** A date, or null when there is no such day (its digits are then checked as numbers). */
function date(year: number | null, month: number, day: number, weekday: number | null = null): Detail | null {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= daysIn(month, year))) return null;
  return { kind: "date", year, month, day, weekday };
}

const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const weekdayEn = (name: string | undefined) => (name ? WEEKDAYS_EN.indexOf(name.slice(0, 3).toLowerCase()) : null);
const weekdayKo = (name: string | undefined) => (name ? WEEKDAYS_KO.indexOf(name) : null);
const yearOf = (raw: string | undefined) => (raw === undefined ? null : raw.length === 2 ? 2000 + Number(raw) : Number(raw));

/** Scheme and host lower-cased, host without "www.", and the rest without a trailing slash. */
function url(raw: string): Detail {
  const [, scheme, authority = "", rest = ""] = /^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/?#]*)(.*)$/i.exec(raw) ?? [];
  const host = authority.toLowerCase().replace(/^www\./, "");
  return { kind: "url", key: host + rest.replace(/\/+(?=[?#]|$)/, ""), host, scheme: scheme?.toLowerCase() ?? null };
}

function phone(raw: string): Detail | null {
  const digits = raw.replace(/\D/g, "");
  // "2026-2027" is a range of years, not a number to call.
  if (digits.length < 7 || digits.length > 15 || /^(?:19|20|21)\d\d-(?:19|20|21)\d\d$/.test(raw)) return null;
  return { kind: "phone", digits, international: raw.startsWith("+") };
}

function amount(value: number, currencies: readonly string[] | undefined): Detail {
  return { kind: "amount", value, currencies: currencies ?? null };
}

// ---------------------------------------------------------------- passes

interface Pass {
  pattern: RegExp;
  /** The claim a match makes, or null to leave the text to later passes. A pass without it hides what it matches. */
  claim?: (match: RegExpExecArray) => Detail | null;
}

/**
 * In order: each pass hides what it claims from the passes after it, so a
 * token is reported once, as its most specific kind.
 */
const PASSES: Pass[] = [
  // Placeholders hold no claims. Only well-formed ones, as lib/facts/placeholders.ts
  // reads them: anything else is published as written, so it is checked.
  { pattern: /\{\{confirm:[a-z_]+\}\}/g },

  // Links, emails first so their domain is not read as a link of its own.
  {
    pattern: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])/g,
    claim: (m) => ({ kind: "url", key: `mailto:${m[0].toLowerCase()}`, host: null, scheme: null }),
  },
  { pattern: new RegExp(String.raw`(?<![A-Za-z])https?:\/\/${URL_CHAR}*${URL_END}`, "gi"), claim: (m) => url(m[0]) },
  { pattern: new RegExp(String.raw`(?<![A-Za-z0-9.@/-])www\.${DOMAIN}(?:[/?#]${URL_REST})?`, "gi"), claim: (m) => url(m[0]) },
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z0-9.@/_-])${DOMAIN}(\/${URL_REST})?`, "g"),
    claim: (m) => (m[2] !== undefined || COMMON_TLDS.has(m[1]!.toLowerCase()) ? url(m[0]) : null),
  },

  // The one stock phrase allowed without a fact. After links, so it stays part of one.
  { pattern: /(?<![\d/])24\/7(?![\d/])/g },

  // Dates. 2027-03-31, 2027/3/31
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./-])(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?![\d/]|-\d)${WEEKDAY_KO}`, "g"),
    claim: (m) => date(Number(m[1]), Number(m[3]), Number(m[4]), weekdayKo(m[5])),
  },
  // 2027.03.31, and "2027. 3. 31." as Intl writes it in Korean
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d\.)(\d{4})\.\s?(\d{1,2})\.\s?(\d{1,2})(?!\d)\.?${WEEKDAY_KO}`, "g"),
    claim: (m) => date(Number(m[1]), Number(m[2]), Number(m[3]), weekdayKo(m[4])),
  },
  // 2027년 3월 31일, 3월 31일(수)
  {
    pattern: new RegExp(String.raw`(?<!\d)(?:(\d{4})\s?년\s?)?(\d{1,2})\s?월\s?(\d{1,2})\s?일${WEEKDAY_KO}`, "g"),
    claim: (m) => date(yearOf(m[1]), Number(m[2]), Number(m[3]), weekdayKo(m[4])),
  },
  // March 31, 2027 / Mar. 31st / Wednesday, March 31
  {
    pattern: new RegExp(String.raw`(?<![a-z])${WEEKDAY_EN}${MONTH_NAME}\s*(\d{1,2})${ORDINAL}(?!\d)${YEAR_AFTER}`, "gi"),
    claim: (m) => date(yearOf(m[4]), monthOf(m[2]!), Number(m[3]), weekdayEn(m[1])),
  },
  // 31 March 2027 / 31st of March
  {
    pattern: new RegExp(String.raw`(?<![\da-z])${WEEKDAY_EN}(\d{1,2})${ORDINAL}\s+(?:of\s+)?${MONTH_NAME}${YEAR_AFTER}`, "gi"),
    claim: (m) => date(yearOf(m[4]), monthOf(m[3]!), Number(m[2]), weekdayEn(m[1])),
  },
  // 3/31, 3/31/2027, and day first when the first number cannot be a month: 31/3/2027
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])${WEEKDAY_KO}`, "g"),
    claim: (m) => {
      const [first, second, year, weekday] = [Number(m[1]), Number(m[2]), yearOf(m[3]), weekdayKo(m[4])];
      return first > 12 ? date(year, second, first, weekday) : date(year, first, second, weekday);
    },
  },
  // 3.31(수): the weekday tells it apart from the decimal 3.31.
  {
    pattern: /(?<!\d)(?<!\d\.)(\d{1,2})\.(\d{1,2})\s?\(([일월화수목금토])(?:요일)?\)/g,
    claim: (m) => date(null, Number(m[1]), Number(m[2]), weekdayKo(m[3])),
  },

  // Phone numbers. +82 2-555-0142, +1 (555) 014-2000, +44 20 7946 0958
  {
    pattern: /(?<![\w+])\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{1,4}([\s.-])\d{2,4}(?:\1\d{2,4}){0,2}(?!\d)/g,
    claim: (m) => phone(m[0]),
  },
  { pattern: /(?<![\w+])\+\d{8,15}(?!\d)/g, claim: (m) => phone(m[0]) },
  // (555) 014-2000, (02) 555-0142
  { pattern: /(?<![\d)])\(\d{2,4}\)\s?\d{3,4}[\s.-]?\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },
  // 02-555-0142, 010-1234-5678, 555.014.2000
  { pattern: /(?<![\d+])(?<!\d[.-])\d{2,4}([.-])\d{3,4}\1\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },
  // 555-0142, 1588-1234
  { pattern: /(?<![\d+])(?<!\d[.-])\d{3,4}-\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },

  // Amounts. $39.99, US$39, ₩39,000, $1.5M
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${alternatives(Object.keys(SYMBOLS))})\s?(${NUM})(${SCALE})?`, "g"),
    claim: (m) => amount(number(m[2]!) * scale(m[3]), SYMBOLS[m[1]!]),
  },
  // USD 39, KRW 39,000, SGD 39,000
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${CODES.join("|")})\s?(${NUM})(${SCALE})?`, "g"),
    claim: (m) => amount(number(m[2]!) * scale(m[3]), [m[1]!]),
  },
  // 39,000원, 3만 9천원, 1.5만원, 3만 원, 39달러
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(?:${KO_COMPOUND}(?:\s?(?:${NUM}))?|(?:${NUM}))\s?(${KO_CURRENCY})`, "g"),
    claim: (m) => amount(koreanValue(m[0]), KO_CURRENCIES[m[1]!]),
  },
  // 39 USD
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(${SCALE})?\s?(${CODES.join("|")})(?![A-Za-z])`, "g"),
    claim: (m) => amount(number(m[1]!) * scale(m[2]), [m[3]!]),
  },
  // 20 dollars, 5,000 won
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(${SCALE})?\s?(${Object.keys(EN_CURRENCIES).join("|")})s?(?![a-z])`, "gi"),
    claim: (m) => amount(number(m[1]!) * scale(m[2]), EN_CURRENCIES[m[3]!.toLowerCase()]),
  },
  // 39 €, 39$
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})\s?([€£$₩¥])`, "g"),
    claim: (m) => amount(number(m[1]!), SYMBOLS[m[2]!]),
  },

  // Percentages. 20%, 20 %, 20 percent, 20퍼센트, 20프로 (not 20프로젝트)
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})\s?(?:%|per\s?cent(?![a-z])|퍼센트|프로(?!젝트|그램|모션|필|세스|듀서))`, "gi"),
    claim: (m) => ({ kind: "percent", value: number(m[1]!) }),
  },

  // Every other number. Magnitudes first, so "3만" is 30,000 and "10k" is 10,000.
  { pattern: new RegExp(String.raw`${NUMBER_START}${KO_COMPOUND}`, "g"), claim: (m) => ({ kind: "number", value: koreanValue(m[0]) }) },
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])${NUMBER_START}(${NUM})(${SCALE})`, "g"),
    claim: (m) => ({ kind: "number", value: number(m[1]!) * scale(m[2]) }),
  },
  // The catch-all: whatever digits are left, glued to letters or not (#Sale2027, 3가지, 1st).
  {
    pattern: new RegExp(String.raw`(${NUM})(?:(?:st|nd|rd|th)(?![A-Za-z]))?`, "g"),
    claim: (m) => ({ kind: "number", value: number(m[1]!) }),
  },
];

/** A private-use character (U+E000) that no pattern matches, put over what a pass has already read. */
const FILLER = String.fromCharCode(0xe000);

/** Full-width forms ("３９，０００원", "２０％", "￦") as ASCII, one character for one so offsets hold. */
function halfWidth(text: string): string {
  // U+FF01 to U+FF5E mirror ASCII "!" to "~"; ￥ and ￦ are the full-width yen and won.
  return text.replace(/[！-～￥￦]/g, (char) => {
    if (char === "￥") return "¥";
    if (char === "￦") return "₩";
    return String.fromCharCode(char.charCodeAt(0) - 0xfee0);
  });
}

function read(original: string): Claim[] {
  let text = halfWidth(original);
  const claims: Claim[] = [];
  for (const { pattern, claim } of PASSES) {
    let masked = "";
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      const detail = claim ? claim(match) : null;
      if (claim && !detail) continue;
      const start = match.index;
      const end = start + match[0].length;
      if (detail) claims.push({ ...detail, text: original.slice(start, end), start, end });
      masked += text.slice(last, start) + FILLER.repeat(end - start);
      last = end;
    }
    text = masked + text.slice(last);
  }
  return claims.sort((a, b) => a.start - b.start);
}

/** Every claim-like token in one text, in order. Placeholder tokens like {{confirm:promo_end_date}} are skipped. */
export function extractClaims(text: string): { kind: ClaimKind; text: string; start: number; end: number }[] {
  return read(text).map((claim) => ({ kind: claim.kind, text: claim.text, start: claim.start, end: claim.end }));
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
  /** What can back an amount: amounts, plain numbers and the facts' own values. */
  amounts: { value: number; currencies: readonly string[] | null }[];
  percents: number[];
  dates: KnownDate[];
  phones: { digits: string; international: boolean }[];
  /** Normalised links, and the hosts a bare domain may match, each with the schemes written (null for none). */
  urls: Map<string, Set<string | null>>;
  hosts: Map<string, Set<string | null>>;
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

const EN_NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100, first: 1, second: 2, third: 3,
};

// Korean native numerals count only before a counter word ("세 달", "두 가지"),
// so a syllable inside another word ("세일") is not read as a number.
const KO_NUMBER_WORDS: Record<string, number> = {
  한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10,
};
// No 일: native numerals rarely count days, and "세일" (sale) would read as three.
const KO_COUNTERS = "달|개월|가지|개|명|번|시간|주|해|장|권|병|잔|분";

/**
 * Numbers a fact writes as words. A fact read as "the first three months"
 * backs copy written natively as "첫 3개월", and "세 달" backs "3 months".
 */
function numberWords(text: string): number[] {
  const found: number[] = [];
  for (const [, word] of text.toLowerCase().matchAll(/(?<![a-z])([a-z]+)(?![a-z])/g)) {
    const value = EN_NUMBER_WORDS[word!];
    if (value !== undefined) found.push(value);
  }
  const korean = new RegExp(`(?<![가-힣])(${Object.keys(KO_NUMBER_WORDS).join("|")})\\s?(?:${KO_COUNTERS})`, "g");
  for (const [, word] of text.matchAll(korean)) found.push(KO_NUMBER_WORDS[word!]!);
  return found;
}

/** `currency` is the fact's own: a plain number in its valueText is written in it. */
function addText(index: Index, text: string, claims: Claim[], currency: readonly string[] | null) {
  for (const claim of claims) {
    switch (claim.kind) {
      case "url":
        remember(index.urls, claim.key, claim.scheme);
        if (claim.host) remember(index.hosts, claim.host, claim.scheme);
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
      case "number":
        index.amounts.push({ value: claim.value, currencies: currency });
        index.numbers.push(claim.value);
        break;
      case "phone":
        break;
    }
  }
  const plain = halfWidth(text);
  // Every digit run as a number too, so "02-555-0142" backs a 555 and "Open 10-7" a 10 and a 7.
  for (const [raw] of plain.matchAll(new RegExp(NUM, "g"))) index.numbers.push(number(raw));
  index.numbers.push(...numberWords(plain));
  // Phone numbers in any layout ("02 555 0142" too), compared by their digits.
  for (const [raw] of plain.matchAll(/\+?\(?\d[\d\s().-]*\d/g)) {
    index.phones.push({ digits: raw.replace(/\D/g, ""), international: raw.startsWith("+") });
  }
}

function buildIndex(known: Known): Index {
  const index: Index = { numbers: [], amounts: [], percents: [], dates: [], phones: [], urls: new Map(), hosts: new Map() };
  for (const fact of known.facts) {
    const currency = fact.currency ? [fact.currency.toUpperCase()] : null;
    const written = read(fact.valueText);
    addText(index, fact.valueText, written, currency);
    const value = fact.valueNumber;
    if (value !== null) {
      index.numbers.push(value);
      // A "20% off" fact does not back "$20", and a "$20" fact does not back "20%".
      // What the valueText shows decides; failing that, a discount with no currency is a percentage.
      const asAmount = written.some((claim) => claim.kind === "amount" && same(claim.value, value));
      const asPercent = written.some((claim) => claim.kind === "percent" && same(claim.value, value));
      const isAmount = currency !== null || asAmount || (fact.attribute === "price" && !asPercent);
      const isPercent = !isAmount && (asPercent || fact.attribute === "discount");
      if (!isPercent) index.amounts.push({ value, currencies: currency });
      if (!isAmount) index.percents.push(value);
    }
    const day = isoDate(fact.valueDate);
    if (day) {
      index.dates.push(day);
      index.numbers.push(day.month, day.day, ...(day.year === null ? [] : [day.year]));
    }
  }
  for (const text of known.texts) addText(index, text, read(text), null);
  return index;
}

/** The national number: without a 1 to 3 digit country code, or without the trunk 0. */
function nationalForms({ digits, international }: { digits: string; international: boolean }): string[] {
  return international ? [1, 2, 3].map((length) => digits.slice(length)) : [digits.replace(/^0/, "")];
}

function backed(claim: Claim, index: Index): boolean {
  switch (claim.kind) {
    case "url": {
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
    case "phone": {
      const mine = nationalForms(claim);
      return index.phones.some(
        (known) =>
          known.digits.includes(claim.digits) ||
          // +82 2-555-0142 and 02-555-0142 are one number. At least 8 digits, so a short tail is not enough.
          nationalForms(known).some((form) => form.length >= 8 && mine.includes(form)),
      );
    }
    case "number":
      return index.numbers.some((value) => same(value, claim.value));
  }
}

/** The claims in the copy that nothing in Known backs. */
export function unmatchedClaims(fields: CopyField[], known: Known): FoundClaim[] {
  const index = buildIndex(known);
  const found: FoundClaim[] = [];
  for (const { field, text } of fields) {
    for (const claim of read(text)) {
      if (!backed(claim, index)) found.push({ kind: claim.kind, text: claim.text, field, start: claim.start, end: claim.end });
    }
  }
  return found;
}
