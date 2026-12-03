import { date, dayOfMonth, HAN_DIGIT, HAN_DIGITS, HAN_NUMERAL, hanValue, RANGE, weekdays, type Pass } from "@/lib/facts/verify/core";

/**
 * Japanese, and the date forms Japanese and Chinese share: "2027年3月31日(水)",
 * "3月まで", "31日まで", "月〜金", "土日", "2割引", "半額", "20パーセント".
 * Intl writes yen as "￥1,299", which is read as "¥" like any full-width
 * form; Japanese copy writes it natively as "1,299円" (zh.ts reads the
 * currency words both languages use).
 */

const WEEKDAYS_JA = "日月火水木金土";
const weekdayJa = (char: string | undefined) => (char ? WEEKDAYS_JA.indexOf(char) : null);
/** Chinese weekday numbers: 星期一 is Monday, 星期日 and 星期天 Sunday. */
export const weekdayZh = (char: string | undefined) => (char === undefined ? null : char === "日" || char === "天" ? 0 : "一二三四五六".indexOf(char) + 1);

/** A Chinese weekday word: 星期三, 周三, 週三, 礼拜三. Not 两周一次 ("every two weeks"), where 周 counts weeks. */
export const ZH_WEEK = String.raw`(?:星期|礼拜|禮拜|(?<![一二两兩三四五六七八九十\d])[周週])`;

/** The weekday written after a date: "(水)", "（水曜日）", "水曜日", "(周三)", "星期三". */
const HAN_WEEKDAY_AFTER = String.raw`(?:\s?[（(]\s?(?:([日月火水木金土])(?:曜日?)?|${ZH_WEEK}([日天一二三四五六]))\s?[)）]|\s?([日月火水木金土])曜日?|\s?${ZH_WEEK}([日天一二三四五六]))?`;
const weekdayAfter = (m: RegExpExecArray, at: number) =>
  weekdayJa(m[at]) ?? weekdayZh(m[at + 1]) ?? weekdayJa(m[at + 2]) ?? weekdayZh(m[at + 3]);

/** A day or month written in Chinese numerals: 三, 十二, 三十一. */
const HAN_SMALL = "(三十[一]?|二?十[一二三四五六七八九]?|[一二三四五六七八九])";
/** A year in Chinese digits, 二〇二七 (〇 is read as 0 before any pass). */
const HAN_YEAR = "([零一二两三四五六七八九0]{4})";
const hanYear = (text: string) => Number([...text].map((char) => (char === "0" ? "0" : String(HAN_DIGITS[char] ?? 0))).join(""));

/** 半角 forms are read as ASCII before any pass, so "～" is "~". */
const TILDE = "[~〜～]";

// ---------------------------------------------------------------- passes, in the order index.ts runs them

/** The end of a range of days, which has the start's month: "3月1日～31日", "3月1日から31日まで", "3月1日至31日". */
export const hanDayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<=(\d{1,2})\s?月\s?(\d{1,2})\s?[日号]?(?:${RANGE}|\s?(?:から|至|到|${TILDE})\s?))(\d{1,2})\s?[日号]`, "g"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(null, Number(m[1]), Number(m[3])) : null),
  },
  {
    pattern: new RegExp(String.raw`(?<!\d)(\d{1,2})\s?月\s?(\d{1,2})(?=(?:${RANGE}|\s?(?:から|至|到|${TILDE})\s?)(\d{1,2})\s?[日号])`, "g"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(null, Number(m[1]), Number(m[2])) : null),
  },
];

/** 2027年3月31日(水), 3月31日, 3月31号, 2027年3月31日星期三, 三月三十一日. */
export const hanDates: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<!\d)(?:(\d{4})\s?年\s?)?(\d{1,2})\s?月\s?(\d{1,2})\s?[日号](?!\s?間)${HAN_WEEKDAY_AFTER}`, "g"),
    claim: (m) => date(m[1] ? Number(m[1]) : null, Number(m[2]), Number(m[3]), weekdayAfter(m, 4)),
  },
  {
    pattern: new RegExp(String.raw`(?<![一二两三四五六七八九十])(?:${HAN_YEAR}年)?${HAN_SMALL}月${HAN_SMALL}[日号]${HAN_WEEKDAY_AFTER}`, "g"),
    claim: (m) => date(m[1] ? hanYear(m[1]) : null, hanValue(m[2]!), hanValue(m[3]!), weekdayAfter(m, 4)),
  },
];

/** 月〜金, 月曜〜金曜, 月曜日から金曜日. */
export const jaWeekdayRanges: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`(?<![\p{Script=Han}\d])([日月火水木金土])(?:曜日?)?\s*(?:${TILDE}|[-–—]|から)\s*([日月火水木金土])(?:曜日?)?(?![\p{Script=Han}])`,
      "gu",
    ),
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayJa(m[1])!, weekdayJa(m[2])!) }),
  },
];

/** 土日, 土日祝 (the weekend, and holidays), 土・日, 月・水・金. */
export const jaWeekdayLists: Pass[] = [
  { pattern: /(?<![\p{Script=Han}\d])土日(?:祝日?)?/gu, claim: () => ({ kind: "weekday", days: [6, 0] }) },
  {
    pattern: /(?<![\p{Script=Han}\d])([日月火水木金土])(?:曜日?)?(?:\s?[・、,/]\s?[日月火水木金土](?:曜日?)?)+(?![\p{Script=Han}])/gu,
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(/([日月火水木金土])(?:曜日?)?/g)].map(([, day]) => weekdayJa(day)!) }),
  },
];

/** 水曜日, 水曜, and (水) on its own. A weekday character alone is a word: 水 is water, 月 the moon. */
export const jaWeekdays: Pass[] = [
  { pattern: /([日月火水木金土])曜日?/g, claim: (m) => ({ kind: "weekday", days: [weekdayJa(m[1])!] }) },
  { pattern: /[（(]\s?([日月火水木金土])\s?[)）]/g, claim: (m) => ({ kind: "weekday", days: [weekdayJa(m[1])!] }) },
];

/** 3月まで, 3〜5月, 3月末, 三月, 十二月. Not 3ヶ月 or 3个月, a number of months. */
export const hanMonths: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[.,])(\d{1,2})(?:\s?(?:${TILDE}|[-–—]|至|到)\s?(\d{1,2}))?\s?月(?!\s?\d)(?![曜])`, "g"),
    claim: (m) => {
      const months = [m[1], m[2]].filter((raw) => raw !== undefined).map(Number);
      return months.every((month) => month >= 1 && month <= 12) ? { kind: "month", months } : null;
    },
  },
  {
    pattern: /(?<![一二两兩三四五六七八九十\d个個ヶか])(十[一二]?|[一二三四五六七八九])月(?![一二三四五六七八九十\d]+[日号])/g,
    claim: (m) => ({ kind: "month", months: [hanValue(m[1]!)] }),
  },
];

/** A day of the month on its own: 31日まで, 15日から, 31号前, 31日截止. Not 3日間 (three days). */
export const hanDays: Pass[] = [
  {
    pattern: /(?<!\d)(?<!\d[.,])(?<![~〜～–—-])(\d{1,2})\s?[日号](?=\s?(?:まで|迄|から|より|締切|〆切|締め切り|截止|前|为止|為止|止|起|开始|開始))/g,
    claim: (m) => dayOfMonth(Number(m[1])),
  },
];

/** "2割引", "3割オフ", "1割": tenths of the price off. 十割 is all of it. "2割5分引き" is 25%. */
export const jaPercents: Pass[] = [
  // 五パーセント, 二十%: a percentage in numerals.
  {
    pattern: new RegExp(String.raw`(${HAN_NUMERAL}+)\s?(?:パーセント|%)`, "g"),
    claim: (m) => ({ kind: "percent", value: hanValue(m[1]!) }),
  },
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[.,])(\d|${HAN_DIGIT})\s?割\s?(\d|${HAN_DIGIT})\s?分(?!\s?\d)`, "g"),
    claim: (m) => {
      const digit = (raw: string) => (/^\d$/.test(raw) ? Number(raw) : hanValue(raw));
      const value = digit(m[1]!) * 10 + digit(m[2]!);
      return value > 0 && value <= 100 ? { kind: "percent", value } : null;
    },
  },
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[.,])(\d+(?:\.\d)?|${HAN_DIGIT}|十)\s?割(?!\s?合)`, "g"),
    claim: (m) => {
      const raw = m[1]!;
      const tenths = /^\d/.test(raw) ? Number(raw) : hanValue(raw);
      return tenths > 0 && tenths <= 10 ? { kind: "percent", value: Math.round(tenths * 1000) / 100 } : null;
    },
  },
];

/** 半額, 半値: half the price. */
export const jaHalf: Pass[] = [{ pattern: /半(?:額|値)/g, claim: () => ({ kind: "percent", value: 50 }) }];

/** A percent written as a word after a number: 20パーセント. */
export const JA_PERCENT = "パーセント";
