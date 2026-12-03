import {
  amount,
  CODE,
  date,
  DOMAIN_START,
  isDomain,
  LABEL,
  link,
  LINK_END,
  NUM,
  NUMBER_START,
  number,
  phone,
  RANGE,
  romanValue,
  scale,
  SCALE,
  SIGN_GAP,
  SYMBOL,
  SYMBOLS,
  TLD,
  tokenKind,
  URL_CHAR,
  URL_END,
  URL_REST,
  WORD_GAP,
  yearOf,
  HAN_COMPOUND,
  hanValue,
  numericDate,
  type Detail,
  type Pass,
} from "@/lib/facts/verify/core";
import * as en from "@/lib/facts/verify/en";
import * as es from "@/lib/facts/verify/es";
import * as hi from "@/lib/facts/verify/hi";
import * as ja from "@/lib/facts/verify/ja";
import * as ko from "@/lib/facts/verify/ko";
import * as zh from "@/lib/facts/verify/zh";
import { CHECKLIST_FIELDS } from "@/lib/facts/placeholders";

const { COUNT_AFTER, COUNT_BEFORE, currencyWord, EN_CURRENCY, EN_NUMBER, ONE_UNIT, wordValue } = en;
const { KO_COMPOUND, KO_CURRENCIES, KO_CURRENCY_AFTER_DIGITS, KO_PERCENT, koreanValue, WEEKDAY_KO, weekdayKo } = ko;


/** A percent sign or word after a number: "20%", "20 percent", "20퍼센트", "20 por ciento", "20パーセント", "20 प्रतिशत". */
const PERCENT = String.raw`%|[Pp]er[\s-]?[Cc]ent(?![A-Za-z])|PERCENT|PER CENT|pct(?![A-Za-z])|${KO_PERCENT}|퍼(?![가-힣])|${es.ES_PERCENT}|${ja.JA_PERCENT}|${hi.HI_PERCENT}`;

const SIGN_AFTER = new RegExp(String.raw`^${SIGN_GAP}(?:([%‰])|(¢)|(${SYMBOL}|\p{Sc}))`, "u");
const WORD_AFTER = new RegExp(
  String.raw`^${WORD_GAP}(?:(${PERCENT})|(cents?(?![A-Za-z]))|(${CODE})(?![A-Za-z])|((?:${EN_CURRENCY})(?:s|es)?)(?![A-Za-z])|(${KO_CURRENCY_AFTER_DIGITS}))`,
  "iu",
);
const SIGN_BEFORE = new RegExp(String.raw`(?:(%)|(${SYMBOL}|\p{Sc}))${SIGN_GAP}$`, "u");
const WORD_BEFORE = new RegExp(String.raw`(?<![A-Za-z])(${CODE}|Rs\.?)${WORD_GAP}$`, "u");

/**
 * A number with a unit beside it is a percentage or an amount, never a plain
 * number, which any digit in a cited fact would back.
 */
function withUnit(match: RegExpExecArray, value: number): Detail | null {
  const end = match.index + match[0].length;
  const after = match.input.slice(end, end + 24);
  const sign = SIGN_AFTER.exec(after);
  if (sign?.[1]) return { kind: "percent", value: sign[1] === "‰" ? value / 10 : value };
  if (sign?.[2]) return amount(value / 100, undefined);
  if (sign?.[3]) return amount(value, SYMBOLS[sign[3]] ?? [sign[3]]);
  const word = WORD_AFTER.exec(after);
  if (word?.[1]) return { kind: "percent", value };
  if (word?.[2]) return amount(value / 100, undefined);
  if (word?.[3]) return amount(value, [word[3].toUpperCase()]);
  if (word?.[4]) return amount(value, currencyWord(word[4]));
  if (word?.[5]) return amount(value, KO_CURRENCIES[word[5]]);
  const before = match.input.slice(Math.max(0, match.index - 16), match.index);
  const signBefore = SIGN_BEFORE.exec(before);
  if (signBefore?.[1]) return { kind: "percent", value };
  if (signBefore?.[2]) return amount(value, SYMBOLS[signBefore[2]] ?? [signBefore[2]]);
  const code = WORD_BEFORE.exec(before)?.[1];
  if (code) return amount(value, /^rs/i.test(code) ? SYMBOLS["₨"] : [code.toUpperCase()]);
  return null;
}

/**
 * In order: each pass hides what it claims from the passes after it, so a
 * token is reported once, as its most specific kind. Each language's passes
 * sit where the reading of every language needs them.
 */
export const PASSES: Pass[] = [
  // Placeholders for a checklist field hold no claims; lib/facts/placeholders.ts shows them
  // as chips and flags them as missing. Any other {{...}} token is claimed by the last pass,
  // and so is one written with lookalike or invisible characters, which nothing would resolve.
  { pattern: new RegExp(String.raw`\{\{confirm:(?:${CHECKLIST_FIELDS.join("|")})\}\}`, "g"), exact: true },

  // Links with a scheme first, so one with a user name ("https://shop@evil.com") is not read as an email.
  // Without an ASCII host ("https://예시.한국"), the whole run is the link.
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])https?:\/\/(?:${URL_CHAR}*${URL_END}${LINK_END}|[^\s]+)`, "giu"),
    claim: (m, written) => link(written, m[0]),
  },
  // Emails before bare domains, so their domain is not read as a link of its own.
  // A lookalike "@" (﹫) makes an address that only looks right.
  {
    pattern: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])/g,
    claim: (m, written) => ({
      kind: "url",
      key: written.toLowerCase() === m[0].toLowerCase() ? `mailto:${m[0].toLowerCase()}` : null,
      host: null,
      scheme: null,
    }),
  },
  {
    pattern: new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}.@/\-])www\.(?:${LABEL}\.)+(?:${TLD})(?::\d{1,5})?(?:[/?#]${URL_REST})?${LINK_END}`, "giu"),
    claim: (m, written) => link(written, m[0]),
  },
  // A bare domain: with a path it is a link whatever it ends in; without one, only with a real top-level domain.
  {
    pattern: new RegExp(
      String.raw`${DOMAIN_START}(?<host>(?:${LABEL}\.)+(?<tld>${TLD}))(?::\d{1,5})?(?<path>\/${URL_REST})?${LINK_END}`,
      "gu",
    ),
    claim: (m, written) => {
      const { host = "", tld = "", path } = m.groups ?? {};
      if (path !== undefined) return link(written, m[0]);
      // A Chinese or Japanese sentence ends in 。, so "…しました。ストア…" is two sentences, not a domain.
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}][。｡]/u.test(written)) return null;
      return isDomain(host, tld) ? link(written, m[0]) : null;
    },
  },

  // The one stock phrase allowed without a fact. After links, so it stays part of one; not as a price ("$24/7").
  { pattern: /(?<![\d/]|\p{Sc}\s?)24\/7(?![\d/%])/gu },
  ...en.enDayRanges,
  ...ko.koDayRanges,
  ...es.esDayRanges,
  ...ja.hanDayRanges,
  ...hi.hiDayRanges,

  // Dates. 2027-03-31, 2027/3/31
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./–—-])(\d{4})([-/–—])(\d{1,2})\2(\d{1,2})(?![\d/]|[-–—]\d)${WEEKDAY_KO}`, "g"),
    claim: (m) => date(Number(m[1]), Number(m[3]), Number(m[4]), weekdayKo(m[5])),
  },
  // 2027.03.31, and "2027. 3. 31." as Intl writes it in Korean
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d\.)(\d{4})\.\s?(\d{1,2})\.\s?(\d{1,2})(?!\d)\.?${WEEKDAY_KO}`, "g"),
    claim: (m) => date(Number(m[1]), Number(m[2]), Number(m[3]), weekdayKo(m[4])),
  },
  ...ko.koDates,
  ...en.enDates,
  ...es.esDates,
  ...ja.hanDates,
  ...hi.hiDates,
  // 3-31-2027, 3.31.2027, and day first when the first number cannot be a month: 31-3-2027
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./-])(\d{1,2})([-.])(\d{1,2})\2(\d{4})(?!\d|[.-]\d)${WEEKDAY_KO}`, "g"),
    claim: (m) => {
      const [first, second, year, weekday] = [Number(m[1]), Number(m[3]), Number(m[4]), weekdayKo(m[5])];
      return numericDate(first, second, year, weekday);
    },
  },
  // 3/31, 3/31/2027, and day first when the first number cannot be a month: 31/3/2027
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])${WEEKDAY_KO}`, "g"),
    claim: (m) => {
      const [first, second, year, weekday] = [Number(m[1]), Number(m[2]), yearOf(m[3]), weekdayKo(m[4])];
      return numericDate(first, second, year, weekday);
    },
  },
  ...ko.koDotWeekdayDates,
  ...en.enOrdinalDates,

  // Weekdays with no date. Abbreviations count only in a range or a list, or capitalised where they are no word.
  ...en.enWeekdayRanges,
  ...ko.koWeekdayRanges,
  ...es.esWeekdayRanges,
  ...ja.jaWeekdayRanges,
  ...zh.zhWeekdayRanges,
  ...hi.hiWeekdayRanges,
  ...en.enWeekdayLists,
  ...ko.koWeekdayLists,
  ...es.esWeekdayLists,
  ...ja.jaWeekdayLists,
  ...zh.zhWeekdayLists,
  ...hi.hiWeekdayLists,
  ...en.enWeekdays,
  ...ko.koWeekdays,
  ...es.esWeekdays,
  ...ja.jaWeekdays,
  ...zh.zhWeekdays,
  ...hi.hiWeekdays,
  // A month with no day.
  ...en.enMonths,
  ...ko.koMonths,
  ...es.esMonths,
  ...ja.hanMonths,
  ...hi.hiMonths,
  // A day of the month on its own.
  ...en.enDays,
  ...ko.koDays,
  ...es.esDays,
  ...ja.hanDays,
  ...hi.hiDays,

  // Phone numbers. +82 2-555-0142, +1 (555) 014-2000, +44 20 7946 0958
  {
    pattern: /(?<![\w+])\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{1,4}([\s.-])\d{2,4}(?:\1\d{2,4}){0,2}(?!\d)/g,
    claim: (m) => phone(m[0]),
  },
  { pattern: /(?<![\w+])\+\d{8,15}(?!\d)/g, claim: (m) => phone(m[0]) },
  // (555) 014-2000, (02) 555-0142
  { pattern: /(?<![\d)])\(\d{2,4}\)\s?\d{3,4}[\s.-]?\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },
  // 02-555-0142, 010-1234-5678, 555.014.2000, and with spaces after a trunk 0: 010 1234 5678
  { pattern: /(?<![\d+])(?<!\d[.-])\d{2,4}([.-])\d{3,4}\1\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },
  { pattern: /(?<![\d+.,])0\d{1,2} \d{3,4} \d{4}(?![\d.,])/g, claim: (m) => phone(m[0]) },
  // 555-0142, 1588-1234
  { pattern: /(?<![\d+])(?<!\d[.-])\d{3,4}-\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },

  // Ranges. "10–50%", "20~30만원", "10 to 20 dollars": the first number takes the second's unit and magnitude.
  {
    pattern: new RegExp(
      String.raw`${NUMBER_START}(${NUM})(?=${RANGE}(?:${NUM})([kKMB]|[백천만억]+)?[^\S\n]?(?:(${PERCENT})|(${KO_CURRENCY_AFTER_DIGITS})|(${CODE})(?![A-Za-z])|((?:${EN_CURRENCY})s?)(?![A-Za-z])|([€£$₩¥])))`,
      "gu",
    ),
    claim: (m) => {
      const [, first = "", magnitude, percent, korean, code, word, symbol] = m;
      const value = magnitude === undefined ? number(first) : /[백천만억]/.test(magnitude) ? koreanValue(first + magnitude) : number(first) * scale(magnitude);
      if (percent !== undefined) return { kind: "percent", value };
      if (korean !== undefined) return amount(value, KO_CURRENCIES[korean]);
      if (code !== undefined) return amount(value, [code.toUpperCase()]);
      return word !== undefined ? amount(value, currencyWord(word)) : amount(value, SYMBOLS[symbol!]);
    },
  },
  // "$39–50", "₩10,000~20,000": the second number has the first's symbol.
  {
    pattern: new RegExp(String.raw`(?<=(?<![A-Za-z])(${SYMBOL})[^\S\n]?(?:${NUM})(?:${SCALE})?${RANGE})(${NUM})(${SCALE})?(?![\d%])`, "gu"),
    claim: (m) => amount(number(m[2]!) * scale(m[3]), SYMBOLS[m[1]!]),
  },

  // Spanish thousands and decimals ("1.299,99 €"), and lakhs and crores ("₹1.5 लाख"), before the plainer forms below.
  ...es.esAmounts,
  ...hi.hiFractions,
  ...hi.hiAmounts,

  // €39,99 and £39·99: a decimal comma or raised point beside a currency symbol.
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${SYMBOL})[^\S\n]?(\d+)[,·](\d{2})(?![\d,])`, "g"),
    claim: (m) => amount(Number(`${m[2]}.${m[3]}`), SYMBOLS[m[1]!]),
  },
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(\d+)[,·](\d{2})(?![\d,])[^\S\n]?([€£$₩¥])`, "g"),
    claim: (m) => amount(Number(`${m[1]}.${m[2]}`), SYMBOLS[m[3]!]),
  },
  // ¥1万, ¥3.5万: a symbol before digits with Chinese magnitudes.
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${SYMBOL})[^\S\n]?(${HAN_COMPOUND}(?:\s?(?:${NUM}))?)`, "g"),
    claim: (m) => amount(hanValue(m[2]!), SYMBOLS[m[1]!]),
  },
  // Amounts. $39.99, US$39, ₩39,000, $1.5M, ₩10만
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${SYMBOL})[^\S\n]?(${KO_COMPOUND}(?:\s?(?:${NUM}))?|${NUM})(${SCALE})?`, "g"),
    claim: (m) => amount(koreanValue(m[2]!) * scale(m[3]), SYMBOLS[m[1]!]),
  },
  // USD 39, KRW 39,000, SGD 39,000, Rs. 499
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${CODE}|Rs\.?)\s?(${NUM})(${SCALE})?`, "g"),
    claim: (m) => amount(number(m[2]!) * scale(m[3]), m[1]!.startsWith("Rs") ? SYMBOLS["₨"] : [m[1]!.toUpperCase()]),
  },
  ...ko.koAmounts,
  ...zh.hanAmounts,
  // 39 USD
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(${SCALE})?\s?(${CODE})(?![A-Za-z])`, "g"),
    claim: (m) => amount(number(m[1]!) * scale(m[2]), [m[3]!.toUpperCase()]),
  },
  ...en.enCurrencyWords,
  // 39 €, 39$
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})\s?([€£$₩¥])`, "g"),
    claim: (m) => amount(number(m[1]!), SYMBOLS[m[2]!]),
  },

  // 12,5 %: a decimal comma before a percent.
  ...es.esPercents,
  // Discounts as Chinese and Japanese write them: 8折 (20% off), 2割引, 百分之二十.
  ...zh.zhPercents,
  ...ja.jaPercents,
  // Percentages. 20%, 20 %, 20 percent, 20-percent, 20 pct, 20퍼센트, 20프로 (not 20프로젝트)
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(?:\s{0,3}|-)(?:${PERCENT})`, "g"),
    claim: (m) => ({ kind: "percent", value: number(m[1]!) }),
  },
  // XX%: Roman numerals as a percentage.
  { pattern: /(?<![A-Za-z])([IVXLCDM]{1,6})[^\S\n]?%/g, claim: (m) => ({ kind: "percent", value: romanValue(m[1]!) }) },

  // Numbers in words.
  ...en.enHalf,
  ...ko.koHalf,
  ...es.esHalf,
  ...ja.jaHalf,
  ...zh.zhHalf,
  ...hi.hiHalf,
  ...en.enDozens,
  // Fifty percent, twenty dollars, two days, three hundred, a million, zero percent.
  {
    pattern: new RegExp(
      String.raw`(?<![A-Za-z'’])(${EN_NUMBER}|zero)(?:[\s-]*(%|per\s?cent(?![a-z])|pct(?![a-z]))|[\s-]+(${EN_CURRENCY})s?(?![a-z]))?(?![A-Za-z])`,
      "gi",
    ),
    claim: (m) => {
      const value = wordValue(m[1]!);
      if (m[2] !== undefined) return { kind: "percent", value };
      if (m[3] !== undefined) return amount(value, currencyWord(m[3]));
      const unit = withUnit(m, value);
      if (unit) return unit;
      // "Zero waste" is no claim; zero counts beside a unit.
      if (/^zero$/i.test(m[1]!)) return null;
      const after = m.input.slice(m.index + m[0].length);
      // "One" alone is a pronoun ("buy one, get one free"); it counts before a unit.
      if (/^one$/i.test(m[1]!)) return ONE_UNIT.test(after) ? { kind: "number", value } : null;
      const before = m.input.slice(Math.max(0, m.index - 16), m.index);
      // A hundred or more is a claim on its own: "a thousand members", "two million fans".
      return value >= 100 || COUNT_AFTER.test(after) || COUNT_BEFORE.test(before) ? { kind: "number", value } : null;
    },
  },
  ...ko.koWords,
  ...zh.hanWords,
  ...es.esWords,
  ...hi.hiWords,
  ...hi.hiUnreadWords,
  ...en.enHashtags,
  ...es.esNumbers,

  // Every other number. Magnitudes first, so "3만" and "3万" are 30,000 and "10k" is 10,000. A unit
  // beside one that the passes above did not take ("$  49", "%50") still makes it money or a percentage.
  {
    pattern: new RegExp(zh.HAN_MAGNITUDE_NUMBER, "g"),
    claim: (m) => withUnit(m, hanValue(m[0])) ?? { kind: "number", value: hanValue(m[0]) },
  },
  {
    pattern: new RegExp(String.raw`${NUMBER_START}${KO_COMPOUND}`, "g"),
    claim: (m) => withUnit(m, koreanValue(m[0])) ?? { kind: "number", value: koreanValue(m[0]) },
  },
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])${NUMBER_START}(${NUM})(${SCALE})`, "g"),
    claim: (m) => withUnit(m, number(m[1]!) * scale(m[2])) ?? { kind: "number", value: number(m[1]!) * scale(m[2]) },
  },
  // The catch-all: whatever digits are left, glued to letters or not (#Sale2027, 3가지, 1st).
  {
    pattern: new RegExp(String.raw`(${NUM})(?:(?:st|nd|rd|th)(?![A-Za-z]))?`, "g"),
    claim: (m) => withUnit(m, number(m[1]!)) ?? { kind: "number", value: number(m[1]!) },
  },
  // Any other number sign (a Kaktovik or Han digit, a leftover superscript): a number nothing can back.
  { pattern: /(?![\u00B2\u00B3\u00B9\u2070-\u2089])[\p{No}\p{Nl}]+/gu, claim: () => ({ kind: "number", value: Number.NaN }) },

  // A token no one can resolve ({{confirm:sale_price}}, {{price}}) would be published as written.
  // Last, so the claims inside a malformed one are still read on their own.
  { pattern: /\{\{[^{}\n]{0,100}\}\}/g, claim: (_, written) => ({ kind: "token", as: tokenKind(written) }) },
];
