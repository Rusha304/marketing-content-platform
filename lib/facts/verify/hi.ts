import { amount, date, dayOfMonth, DOLLARS, NUM, NUMBER_START, number, weekdays, type Pass } from "@/lib/facts/verify/core";

/**
 * Hindi: "31 मार्च 2027", "सोमवार से शुक्रवार", "₹1,29,999" (Indian
 * grouping, read by NUM), "रु 499", "1,299 रुपये", "1.5 लाख", "20 प्रतिशत",
 * "आधी कीमत". Devanagari digits are read as digits before any pass.
 */

/** Not inside a word: Devanagari vowel signs are marks, so a word is letters and marks. */
const B = String.raw`(?<![\p{L}\p{M}])`;
const E = String.raw`(?![\p{L}\p{M}])`;

// Spellings vary: फ़रवरी with or without the nukta, precomposed or not; सितंबर and सितम्बर.
const MONTH_HI = String.raw`(जनवरी|(?:फ़|फ़?)रवरी|मार्च|अप्रैल|अप्रेल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|अक्तूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)`;
const monthHi = (name: string): number => {
  const plain = name.replace(/फ़/g, "फ").replace(/़/g, "").replace(/म्ब/g, "ंब").replace("अक्तूबर", "अक्टूबर").replace("अप्रेल", "अप्रैल");
  return ["जनवरी", "फरवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"].indexOf(plain) + 1;
};

// Sunday first. गुरुवार and बृहस्पतिवार are both Thursday.
const DAY_HI = String.raw`(रविवार|सोमवार|मंगलवार|बुधवार|गुरुवार|बृहस्पतिवार|शुक्रवार|शनिवार)`;
const weekdayHi = (name: string) => (name === "बृहस्पतिवार" ? 4 : ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"].indexOf(name));

/** Rupee and other currency words after a number. */
const HI_CURRENCIES: Record<string, readonly string[]> = {
  रुपये: ["INR"],
  रुपए: ["INR"],
  रुपया: ["INR"],
  रूपये: ["INR"],
  रूपए: ["INR"],
  डॉलर: DOLLARS,
  डालर: DOLLARS,
  यूरो: ["EUR"],
  पाउंड: ["GBP"],
  येन: ["JPY"],
  वॉन: ["KRW"],
};
const HI_CURRENCY = `(${Object.keys(HI_CURRENCIES).join("|")})`;
/** रु, रु., रू and ₹ before a number. Rs. is read with the currency codes. */
const RUPEE_BEFORE = String.raw`(?:₹|रु\.?|रू\.?)`;

/** A percent written as a word after a number. */
export const HI_PERCENT = String.raw`प्रतिशत|(?:फ़|फ़?)ीसदी`;

// करोड़ is written with ड़ precomposed (U+095C) or as ड and a nukta.
const LAKH_WORD = String.raw`(लाख|करो(?:\u095C|\u0921\u093C)|lakhs?|crores?)`;
const lakh = (word: string) => (/^(?:लाख|lakh)/i.test(word) ? 1e5 : 1e7);

// Numbers in words, read before a percent, a currency or a count of days.
const HI_NUMBERS: Record<string, number> = {
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, पांच: 5, छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, पंद्रह: 15, बीस: 20,
  पच्चीस: 25, तीस: 30, चालीस: 40, पचास: 50, साठ: 60, सत्तर: 70, पचहत्तर: 75, अस्सी: 80, नब्बे: 90, सौ: 100,
  हजार: 1000,
  "\u0939\u095B\u093E\u0930": 1000,
  "\u0939\u091C\u093C\u093E\u0930": 1000,
};
const HI_NUMBER = `(${Object.keys(HI_NUMBERS).sort((a, b) => b.length - a.length).join("|")})`;

/** Numbers a Hindi fact writes as words, for backing copy that writes them in digits. */
export function hiNumberWords(text: string): number[] {
  return [...text.matchAll(new RegExp(String.raw`${B}${HI_NUMBER}${E}`, "gu"))].map(([, word]) => HI_NUMBERS[word!]!);
}

// ---------------------------------------------------------------- passes, in the order index.ts runs them

/** "1 से 31 मार्च": the start of the range has the end's month. */
export const hiDayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<!\d)(\d{1,2})(?=\s*(?:से|-|–)\s*\d{1,2}\s+${MONTH_HI}(?:,?\s+(\d{4}))?)`, "gu"),
    claim: (m) => date(m[3] ? Number(m[3]) : null, monthHi(m[2]!), Number(m[1])),
  },
];

/** 31 मार्च 2027, बुधवार, 31 मार्च 2027, 1 अप्रैल. */
export const hiDates: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?:${B}${DAY_HI},?\s+)?(?<!\d)(\d{1,2})\s+${MONTH_HI}${E}(?:,?\s+(\d{4})(?!\d))?`, "gu"),
    claim: (m) => date(m[4] ? Number(m[4]) : null, monthHi(m[3]!), Number(m[2]), m[1] ? weekdayHi(m[1]) : null),
  },
];

/** सोमवार से शुक्रवार (तक), सोमवार-शुक्रवार. */
export const hiWeekdayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`${B}${DAY_HI}\s*(?:से|-|–|—)\s*${DAY_HI}${E}`, "gu"),
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayHi(m[1]!), weekdayHi(m[2]!)) }),
  },
];

/** शनिवार और रविवार; सोमवार, बुधवार और शुक्रवार. */
export const hiWeekdayLists: Pass[] = [
  {
    pattern: new RegExp(String.raw`${B}${DAY_HI}(?:\s*(?:,|और|व|तथा)\s*${DAY_HI})+${E}`, "gu"),
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(new RegExp(DAY_HI, "gu"))].map(([day]) => weekdayHi(day)) }),
  },
];

export const hiWeekdays: Pass[] = [
  { pattern: new RegExp(String.raw`${B}${DAY_HI}${E}`, "gu"), claim: (m) => ({ kind: "weekday", days: [weekdayHi(m[1]!)] }) },
];

/** A month with no day: "मार्च तक". */
export const hiMonths: Pass[] = [
  { pattern: new RegExp(String.raw`${B}${MONTH_HI}${E}`, "gu"), claim: (m) => ({ kind: "month", months: [monthHi(m[1]!)] }) },
];

/** A day of the month on its own: "31 तारीख तक". */
export const hiDays: Pass[] = [{ pattern: /(?<![\d.,])(\d{1,2})\s?तारीख/gu, claim: (m) => dayOfMonth(Number(m[1])) }];

/** ₹1.5 लाख, 2 करोड़ रुपये, 50 lakh; रु 499; 1,299 रुपये. */
export const hiAmounts: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`(?:(${RUPEE_BEFORE}|Rs\.?)[^\S\n]?)?${NUMBER_START}(${NUM})[^\S\n]?${LAKH_WORD}(?![\p{L}\p{M}])(?:[^\S\n]?${HI_CURRENCY})?`,
      "giu",
    ),
    claim: (m) => {
      const value = number(m[2]!) * lakh(m[3]!);
      return m[1] !== undefined || m[4] !== undefined ? amount(value, ["INR"]) : { kind: "number", value };
    },
  },
  {
    pattern: new RegExp(String.raw`(?<![\p{L}\p{M}])(?:रु\.?|रू\.?)[^\S\n]?(${NUM})`, "gu"),
    claim: (m) => amount(number(m[1]!), ["INR"]),
  },
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})[^\S\n]?${HI_CURRENCY}${E}`, "gu"),
    claim: (m) => amount(number(m[1]!), HI_CURRENCIES[m[2]!]),
  },
];

/** आधी कीमत, आधे दाम: half the price. */
export const hiHalf: Pass[] = [
  { pattern: new RegExp(String.raw`${B}आध(?:ी|े|ा)\s+(?:क(?:़)?ीमत|क़ीमत|दाम)${E}`, "gu"), claim: () => ({ kind: "percent", value: 50 }) },
];

/** बीस प्रतिशत, पाँच सौ रुपये, तीन दिन: numbers in words where an offer depends on them. */
export const hiWords: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`${B}${HI_NUMBER}(?:\s+(सौ|हजार|\u0939\u095B\u093E\u0930|\u0939\u091C\u093C\u093E\u0930))?\s+(?:(${HI_PERCENT})|${HI_CURRENCY}|(दिन|ह(?:\u095E|\u092B\u093C?)्ते|महीने|सीटें))${E}`,
      "gu",
    ),
    claim: (m) => {
      const [, first = "", magnitude, percent, currency, count] = m;
      const value = HI_NUMBERS[first]! * (magnitude ? HI_NUMBERS[magnitude]! : 1);
      if (percent !== undefined) return { kind: "percent", value };
      if (currency !== undefined) return amount(value, HI_CURRENCIES[currency]);
      return count !== undefined && value >= 2 ? { kind: "number", value } : null;
    },
  },
];
