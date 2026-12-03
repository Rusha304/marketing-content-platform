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

// करोड़ is written with ड़ precomposed (U+095C) or as ड and a nukta; हज़ार with or without the nukta.
const THOUSAND_HI = String.raw`ह(?:ज|\u095B|\u091C\u093C)ार`;
const LAKH_WORD = String.raw`(लाख|करो(?:\u095C|\u0921\u093C)|${THOUSAND_HI}|lakhs?|crores?)`;
const lakh = (word: string) => (/^(?:लाख|lakh)/i.test(word) ? 1e5 : /^ह/.test(word) ? 1e3 : 1e7);

// Numbers in words, read before a percent, a currency or a count of days. Hindi has a word for
// each number to a hundred; a spelling not listed here is still flagged (hiUnreadWords).
const HI_NUMBERS: Record<string, number> = {
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, पांच: 5, छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
  ग्यारह: 11, बारह: 12, तेरह: 13, चौदह: 14, पंद्रह: 15, सोलह: 16, सत्रह: 17, अठारह: 18, उन्नीस: 19, बीस: 20,
  इक्कीस: 21, बाईस: 22, तेईस: 23, चौबीस: 24, पच्चीस: 25, छब्बीस: 26, सत्ताईस: 27, अट्ठाईस: 28, उनतीस: 29, तीस: 30,
  इकतीस: 31, बत्तीस: 32, तैंतीस: 33, चौंतीस: 34, पैंतीस: 35, छत्तीस: 36, सैंतीस: 37, अड़तीस: 38, उनतालीस: 39, चालीस: 40,
  इकतालीस: 41, बयालीस: 42, तैंतालीस: 43, चवालीस: 44, पैंतालीस: 45, छियालीस: 46, सैंतालीस: 47, अड़तालीस: 48, उनचास: 49, पचास: 50,
  इक्यावन: 51, बावन: 52, तिरपन: 53, चौवन: 54, पचपन: 55, छप्पन: 56, सत्तावन: 57, अट्ठावन: 58, उनसठ: 59, साठ: 60,
  इकसठ: 61, बासठ: 62, तिरसठ: 63, चौंसठ: 64, पैंसठ: 65, छियासठ: 66, सड़सठ: 67, अड़सठ: 68, उनहत्तर: 69, सत्तर: 70,
  इकहत्तर: 71, बहत्तर: 72, तिहत्तर: 73, चौहत्तर: 74, पचहत्तर: 75, छिहत्तर: 76, सतहत्तर: 77, अठहत्तर: 78, उन्यासी: 79, अस्सी: 80,
  इक्यासी: 81, बयासी: 82, तिरासी: 83, चौरासी: 84, पचासी: 85, छियासी: 86, सत्तासी: 87, अट्ठासी: 88, नवासी: 89, नब्बे: 90,
  इक्यानवे: 91, बानवे: 92, तिरानवे: 93, चौरानवे: 94, पचानवे: 95, छियानवे: 96, सत्तानवे: 97, अट्ठानवे: 98, निन्यानवे: 99, सौ: 100,
  हजार: 1000,
  "\u0939\u095B\u093E\u0930": 1000,
  "\u0939\u091C\u093C\u093E\u0930": 1000,
};
/** What a number in words is multiplied by: पाँच सौ, दो हज़ार, एक लाख, दो करोड़. */
const HI_MAGNITUDES: Record<string, number> = {
  सौ: 100,
  हजार: 1000,
  "\u0939\u095B\u093E\u0930": 1000,
  "\u0939\u091C\u093C\u093E\u0930": 1000,
  लाख: 1e5,
  "\u0915\u0930\u094B\u095C": 1e7,
  "\u0915\u0930\u094B\u0921\u093C": 1e7,
};
const HI_MAGNITUDE = `(${Object.keys(HI_MAGNITUDES).join("|")})`;
const HI_MAGNITUDE_WORD = `(?:${Object.keys(HI_MAGNITUDES).join("|")})`;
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
      String.raw`${B}${HI_NUMBER}(?:\s+${HI_MAGNITUDE})?\s+(?:(${HI_PERCENT})|${HI_CURRENCY}|(दिन|ह(?:\u095E|\u092B\u093C?)्ते|महीने|सीटें))${E}`,
      "gu",
    ),
    claim: (m) => {
      const [, first = "", magnitude, percent, currency, count] = m;
      const value = HI_NUMBERS[first]! * (magnitude ? HI_MAGNITUDES[magnitude]! : 1);
      if (percent !== undefined) return { kind: "percent", value };
      if (currency !== undefined) return amount(value, HI_CURRENCIES[currency]);
      return count !== undefined && value >= 2 ? { kind: "number", value } : null;
    },
  },
  // पाँच सौ ग्राहक, दो लाख लोग: a large round number on its own is a claim too.
  {
    pattern: new RegExp(String.raw`${B}${HI_NUMBER}\s+${HI_MAGNITUDE}${E}`, "gu"),
    claim: (m) => ({ kind: "number", value: HI_NUMBERS[m[1]!]! * HI_MAGNITUDES[m[2]!]! }),
  },
];

/**
 * A word where a number goes that the passes above could not read: "बारह
 * प्रतिशत" spelled another way, "कई लाख रुपये". Flagged, since a reading
 * that skipped it would let the copy state any figure.
 */
export const hiUnreadWords: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`${B}[\p{Script=Devanagari}--[\u0964\u0965]]+(?:\s+${HI_MAGNITUDE})?\s+(?:(${HI_PERCENT})|${HI_MAGNITUDE}|(रुपये|रुपए|रुपया|रूपये|रूपए))${E}`,
      "gv",
    ),
    claim: (m) => ({ kind: "unread", as: m[2] !== undefined ? "percent" : m[4] !== undefined ? "amount" : "number" }),
  },
];

// ढ़ is precomposed (U+095D) or ढ and a nukta.
const DHA = String.raw`(?:\u095D|\u0922\u093C)`;
const FRACTION_HI = String.raw`(डे${DHA}|ढाई|सा${DHA}े|सवा|पौने)`;

/**
 * Fractions Hindi writes before a number: डेढ़ सौ (150), ढाई हज़ार (2,500),
 * साढ़े 3 लाख (350,000), सवा दो (2.25), पौने दो सौ (175). Read with the number
 * they belong to, before the passes that would read the number alone.
 */
export const hiFractions: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`${B}${FRACTION_HI}(?:\s+(?:(\d+(?:\.\d+)?)|(?!${HI_MAGNITUDE_WORD}${E})${HI_NUMBER}))?(?:\s+${HI_MAGNITUDE})?(?:\s+(?:(${HI_PERCENT})|${HI_CURRENCY}))?${E}`,
      "gu",
    ),
    claim: (m) => {
      const [, fraction = "", digits, word, magnitude, percent, currency] = m;
      const n = digits !== undefined ? Number(digits) : word !== undefined ? HI_NUMBERS[word]! : undefined;
      const plain = fraction.replace(/\u0922\u093C/g, "\u095D");
      const base = plain.startsWith("डे")
        ? n === undefined ? 1.5 : Number.NaN
        : plain === "ढाई"
          ? n === undefined ? 2.5 : Number.NaN
          : plain.startsWith("सा")
            ? n === undefined ? Number.NaN : n + 0.5
            : plain === "सवा"
              ? (n ?? 1) + 0.25
              : (n ?? 1) - 0.25;
      const as = percent !== undefined ? "percent" : currency !== undefined ? "amount" : "number";
      if (Number.isNaN(base)) return { kind: "unread", as };
      const value = Math.round(base * (magnitude ? HI_MAGNITUDES[magnitude]! : 1) * 100) / 100;
      if (percent !== undefined) return { kind: "percent", value };
      if (currency !== undefined) return amount(value, HI_CURRENCIES[currency]);
      return { kind: "number", value };
    },
  },
];
