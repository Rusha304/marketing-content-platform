import {
  amount,
  date,
  dayOfMonth,
  DOLLARS,
  NUM,
  NUMBER_START,
  ORDINAL,
  RANGE,
  scale,
  SCALE,
  number,
  weekdays,
  YEAR_AFTER,
  yearOf,
  type Pass,
} from "@/lib/facts/verify/core";

/** English: currency words, months and weekdays, numbers in words. */

/** English currency words, so "20 dollars" or "20 bucks" is held to a price and not read as a plain 20. */
export const EN_CURRENCIES: Record<string, readonly string[]> = {
  dollar: DOLLARS,
  buck: DOLLARS,
  euro: ["EUR"],
  pound: ["GBP"],
  quid: ["GBP"],
  won: ["KRW"],
  yen: ["JPY"],
  yuan: ["CNY"],
  rupee: ["INR", "PKR", "LKR", "NPR"],
  peso: ["MXN", "PHP", "COP", "CLP", "ARS"],
};
export const EN_CURRENCY = Object.keys(EN_CURRENCIES).join("|");
export const currencyWord = (word: string) => EN_CURRENCIES[word.toLowerCase().replace(/s$/, "")];
/** Which dollar or rupee: "20 US dollars", "20 Hong Kong dollars". */
export const COUNTRY_ADJECTIVE = String.raw`(?:U\.?S\.?|American|Canadian|Australian|Singapore|Hong[^\S\n]?Kong|New[^\S\n]Zealand|NZ|Taiwan(?:ese)?|Mexican|Korean|Japanese|Chinese|Indian|Brazilian)`;

export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const MONTH_WORD = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])`;
export const MONTH_NAME = String.raw`${MONTH_WORD}\.?`;
export const WEEKDAYS_EN = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const DAY_EN = String.raw`sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?`;
export const DAY_EN_CAPITAL = String.raw`Sun(?:day)?|Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?`;
export const WEEKDAY_EN = String.raw`(?:(${DAY_EN})(?![a-z])\.?,?\s+)?`;

// English numbers in words. "one" is left to the pass, which counts it only before a unit.
export const EN_ONES = "one|two|three|four|five|six|seven|eight|nine";
export const EN_TEENS = "ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen";
export const EN_TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
export const EN_UNDER_100 = String.raw`(?:(?:${EN_TENS})(?:[\s-](?:${EN_ONES}))?|${EN_TEENS}|${EN_ONES})`;
export const EN_UNDER_1000 = String.raw`(?:(?:${EN_UNDER_100}|a)\s+hundred(?:\s+(?:and\s+)?${EN_UNDER_100})?|${EN_UNDER_100})`;
export const EN_UNDER_MILLION = String.raw`(?:(?:${EN_UNDER_1000}|a)\s+thousand(?:,?\s+(?:and\s+)?${EN_UNDER_1000})?|${EN_UNDER_1000})`;
export const EN_NUMBER = String.raw`(?:(?:${EN_UNDER_1000}|a)\s+(?:million|billion)(?:,?\s+(?:and\s+)?${EN_UNDER_MILLION})?|${EN_UNDER_MILLION})`;
/** Days of the month as ordinal words: "March first", "the twenty-first of March". */
export const EN_ORDINAL_DAY = String.raw`(?:(?:twenty|thirty)[\s-]?)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|tenth|eleventh|twelfth|(?:thir|four|fif|six|seven|eigh|nine)teenth|twentieth|thirtieth`;
/** What "one" must come before to be a number: "one day only", not "buy one, get one free". */
export const ONE_UNIT = /^[\s-]+(?:days?|nights?|weeks?|months?|years?|hours?|minutes?|items?|pieces?)(?![a-z])/i;
// Under a hundred, a number word with no percent or currency is a claim only where it counts something an
// offer depends on ("two days left", "three more spots", "buy two", "only five"), not in "two friends, one table".
export const COUNT_AFTER =
  /^[\s-]+(?:more[\s-]+)?(?:days?|nights?|weeks?|months?|years?|hours?|minutes?|items?|pieces?|spots?|seats?|places?|tickets?|sessions?|classes|class|lessons?|visits?|times|left|remaining|free|winners?)(?![a-z])/i;
export const COUNT_BEFORE = /(?:^|[^A-Za-z])(?:only|just|last|top|over|under|up\s+to|more\s+than|at\s+least|buy|get|within|first)[\s-]+$/i;

/** May and March are verbs too: as months they follow a preposition ("ends in May"). */
export const BEFORE_MONTH =
  /(?:^|[^A-Za-z])(?:in|into|to|for|until|till|through|thru|by|from|this|next|last|of|during|before|after|since|early|late|mid|end|ends|ending|start|starts|starting|throughout|every)[\s-]+$/i;

export const EN_CARDINALS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
export const EN_ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30,
};

/** "two hundred and fifty" is 250, "twenty-five thousand" is 25,000, "twenty-first" is 21. */
export function wordValue(phrase: string): number {
  let total = 0;
  let current = 0;
  for (const word of phrase.toLowerCase().split(/[\s,-]+/)) {
    if (word === "a") current = 1;
    else if (word === "hundred") current = (current || 1) * 100;
    else if (word === "thousand" || word === "million" || word === "billion") {
      total += (current || 1) * (word === "thousand" ? 1e3 : word === "million" ? 1e6 : 1e9);
      current = 0;
    } else current += EN_CARDINALS[word] ?? EN_ORDINALS[word] ?? 0;
  }
  return total + current;
}

export const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
export const weekdayEn = (name: string | undefined) => (name ? WEEKDAYS_EN.indexOf(name.slice(0, 3).toLowerCase()) : null);
/** May and March are words too; they count in lower case only where nothing else could be meant. */
export const isVerbMonth = (name: string) => /^(?:may|march)$/.test(name);

const EN_NUMBER_WORDS: Record<string, number> = { ...EN_CARDINALS, hundred: 100, thousand: 1000, dozen: 12, first: 1, second: 2, third: 3 };

/** Numbers an English fact writes as words ("the first three months"), for backing copy that writes them in digits. */
export function enNumberWords(text: string): number[] {
  const found: number[] = [];
  for (const [, word] of text.toLowerCase().matchAll(/(?<![a-z])([a-z]+)(?![a-z])/g)) {
    const value = EN_NUMBER_WORDS[word!];
    if (value !== undefined) found.push(value);
  }
  return found;
}

// ---------------------------------------------------------------- passes, in the order index.ts runs them

/** The end of a range of days in English, which has the month of the start: "March 1–31". */
export const enDayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<=(?<![a-z])${MONTH_NAME}\s*(\d{1,2})${ORDINAL}${RANGE})(\d{1,2})${ORDINAL}(?![\d:])${YEAR_AFTER}`, "gi"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(yearOf(m[4]), monthOf(m[1]!), Number(m[3])) : null),
  },
];

/** March 31, 2027 / 31 March 2027 / Jan–Mar. */
export const enDates: Pass[] = [
  // March 31, 2027 / Mar. 31st / Wednesday, March 31
  {
    pattern: new RegExp(String.raw`(?<![a-z])${WEEKDAY_EN}${MONTH_NAME}\s*(\d{1,2})${ORDINAL}(?!\d)${YEAR_AFTER}`, "gi"),
    claim: (m) => date(yearOf(m[4]), monthOf(m[2]!), Number(m[3]), weekdayEn(m[1])),
  },
  // 31 March 2027 / 31st of March
  {
    pattern: new RegExp(String.raw`(?<![\da-z])${WEEKDAY_EN}(\d{1,2})${ORDINAL}\s*(?:of\s+)?${MONTH_NAME}${YEAR_AFTER}`, "gi"),
    claim: (m) => date(yearOf(m[4]), monthOf(m[3]!), Number(m[2]), weekdayEn(m[1])),
  },
  // Jan–Mar, March to May. After full dates, so "Mar 1–Apr 30" keeps its days.
  {
    pattern: new RegExp(String.raw`(?<![a-z])${MONTH_NAME}\s*(?:[-–—~]|to|through|thru|till|until)\s*${MONTH_WORD}`, "gi"),
    claim: (m) => (isVerbMonth(m[1]!) || isVerbMonth(m[2]!) ? null : { kind: "month", months: [monthOf(m[1]!), monthOf(m[2]!)] }),
  },
];

/** Days written as ordinal words: "March first", "the first of April". */
export const enOrdinalDates: Pass[] = [
  // March first, Wednesday, March thirty-first. Ordinal words only: "in March two stores open" is no date.
  {
    pattern: new RegExp(String.raw`(?<![a-z])${WEEKDAY_EN}(${MONTH_WORD})[^\S\n]+(?:the[^\S\n]+)?(${EN_ORDINAL_DAY})(?![a-z-])`, "gi"),
    claim: (m) => (isVerbMonth(m[2]!) ? null : date(null, monthOf(m[2]!), wordValue(m[4]!), weekdayEn(m[1]))),
  },
  // The first of April, the twenty-first of March.
  {
    pattern: new RegExp(String.raw`(?<![a-z])(${EN_ORDINAL_DAY})[^\S\n]+of[^\S\n]+${MONTH_NAME}`, "gi"),
    claim: (m) => date(null, monthOf(m[2]!), wordValue(m[1]!)),
  },
];

/** Mon–Fri, Friday to Sunday. */
export const enWeekdayRanges: Pass[] = [
  // Weekdays with no date: Mon–Fri, Friday to Sunday, 월~금, 금요일까지. Abbreviations count
  // only in a range or a list, or capitalised where they are no word ("Fri"), since "sat",
  // "sun" and "wed" are words.
  {
    pattern: new RegExp(
      String.raw`(?<![a-z])(${DAY_EN})s?\.?(?:\s*[-–—~〜]\s*|\s+(?:to|through|thru|till|until)\s+)(${DAY_EN})s?(?![a-z])`,
      "gi",
    ),
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayEn(m[1])!, weekdayEn(m[2])!) }),
  },
];

/** Sat & Sun, Mon, Wed, Fri. */
export const enWeekdayLists: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`(?<![A-Za-z\u1680])(?:${DAY_EN_CAPITAL})s?\.?(?:[^\S\n]*(?:&|and|,|\/|\+)[^\S\n]*(?:${DAY_EN_CAPITAL})s?\.?)+(?![A-Za-z\u1680])`,
      "g",
    ),
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(/Sun|Mon|Tue|Wed|Thu|Fri|Sat/g)].map(([day]) => weekdayEn(day)!) }),
  },
];

/** One weekday on its own: "ends Friday", "Tues". */
export const enWeekdays: Pass[] = [
  { pattern: /(?<![a-z\u1680])(sun|mon|tues|wednes|thurs|fri|satur)days?(?![a-z\u1680])/gi, claim: (m) => ({ kind: "weekday", days: [weekdayEn(m[1])!] }) },
  // Not "Mon amie": a lower-case word after it makes it French.
  {
    pattern: /(?<![A-Za-z'’\u1680])(Mon(?![^\S\n]+[a-zà-ÿ])|Tues?|Thur?s?|Fri|MON|TUES?|THU(?:RS?)?|FRI)\.?(?![A-Za-z'’\u1680])/g,
    claim: (m) => ({ kind: "weekday", days: [weekdayEn(m[1])!] }),
  },
];

/** A month with no day: "ends in March", "until Sept". */
export const enMonths: Pass[] = [
  // A month with no day: "ends in March", "until april". May and March only capitalised after a preposition.
  {
    pattern: /(?<![A-Za-z\u1680])(january|february|march|april|may|june|july|august|september|october|november|december)(?![A-Za-z\u1680])/gi,
    claim: (m) => {
      const name = m[1]!;
      if (isVerbMonth(name.toLowerCase()) && (name[0] !== "M" || !BEFORE_MONTH.test(m.input.slice(0, m.index)))) return null;
      return { kind: "month", months: [monthOf(name)] };
    },
  },
  // Abbreviated after a word that asks for a date: "ends Dec.", "until Sept".
  {
    pattern: /(?<=(?:^|[^A-Za-z])(?:[Uu]ntil|[Tt]ill|[Tt]hru|[Tt]hrough|[Bb]y|[Ee]nds?|[Ee]nding|[Bb]efore|[Aa]fter|[Ss]ince|[Dd]uring|[Ii]n)[^\S\n]+)(Jan|Feb|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.?(?![A-Za-z'’])/g,
    claim: (m) => ({ kind: "month", months: [monthOf(m[1]!)] }),
  },
];

/** A day of the month on its own: "until the 31st". */
export const enDays: Pass[] = [
  // A day of the month on its own: "until the 31st", "31일까지". Not "on the 2nd floor" or "30일 무료" (30 days).
  {
    pattern:
      /(?<=(?:^|[^A-Za-z])(?:[Uu]ntil|[Tt]ill|[Bb]y|[Bb]efore|[Aa]fter|[Ff]rom|[Oo]n|[Ee]nds?|[Ee]nding|[Tt]hrough|[Tt]hru|[Ss]tarts?|[Ss]tarting)[^\S\n]+the[^\S\n]+)(\d{1,2})(?:st|nd|rd|th)(?![A-Za-z])(?![^\S\n]+[a-z])/g,
    claim: (m) => dayOfMonth(Number(m[1])),
  },
];

/** 20 dollars, 5,000 won, 50 cents. */
export const enCurrencyWords: Pass[] = [
  // 20 dollars, 5,000 won, 20 bucks, 20 US dollars
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(${SCALE})?(?:[^\S\n]|-)?(?:${COUNTRY_ADJECTIVE}[^\S\n]+)?(${EN_CURRENCY})s?(?![a-z])`, "gi"),
    claim: (m) => amount(number(m[1]!) * scale(m[2]), currencyWord(m[3]!)),
  },
  // 50 cents, 50¢
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})[^\S\n]?(?:¢|[Cc]ents?(?![A-Za-z]))`, "g"),
    claim: (m) => amount(number(m[1]!) / 100, undefined),
  },
];

/** Half price, half off, half the price: 50%. */
export const enHalf: Pass[] = [
  // Numbers in words. Half price, half off and half the price are 50%, and so are ½ price, 반값 and 반액.
  {
    pattern: /(?<![A-Za-z\d.])(?:half|0\.5)[\s-]+(?:the\s+)?(?:price|off)(?![A-Za-z])/gi,
    claim: (_, written) => (/^(?:half|½)/i.test(written) ? { kind: "percent", value: 50 } : null),
  },
];

/** A dozen, half a dozen, two dozen. */
export const enDozens: Pass[] = [
  // A dozen, half a dozen, two dozen.
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z'’])(a|one|half\s+a|${EN_UNDER_100})\s+dozen(?![A-Za-z])`, "gi"),
    claim: (m) => ({ kind: "number", value: /^half/i.test(m[1]!) ? 6 : wordValue(m[1]!.replace(/^one$/i, "a")) * 12 }),
  },
];

/** Numbers inside a lower-case hashtag: #fiftypercentoff, #twodaysleft. */
export const enHashtags: Pass[] = [
  // A hashtag in one lower-case run: #fiftypercentoff, #halfprice, #savetwentydollars, #twodaysleft. The number
  // starts the tag or follows a word that asks for one, so #weightoff, #someoneday and #oneoff are no claims.
  {
    pattern: new RegExp(
      String.raw`(?<=#(?:save|get|take|extra|only|just|upto|over|first|last|sale|enjoy)?)(?:half(?:price|off)|((?:${EN_TENS})(?:${EN_ONES})?|${EN_TEENS}|${EN_ONES})(?:(percent|pct)|(dollars?|bucks?|euros?|won)|days?|nights?|weeks?|months?|years?|hours?|items?))`,
      "giu",
    ),
    claim: (m) => {
      const [, numeral, percent, money] = m;
      if (numeral === undefined) return { kind: "percent", value: 50 };
      const value = wordValue(numeral.replace(new RegExp(String.raw`^(${EN_TENS})`, "i"), "$1 "));
      if (percent !== undefined) return { kind: "percent", value };
      return money !== undefined ? amount(value, currencyWord(money)) : { kind: "number", value };
    },
  },
];
