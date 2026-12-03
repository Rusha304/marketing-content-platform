import { amount, date, dayOfMonth, DOLLARS, NUM, NUMBER_START, number, RANGE, weekdays, yearOf, type Pass } from "@/lib/facts/verify/core";

/** Korean: won and other currency words, 년월일 dates, weekdays, Sino-Korean and native numbers. */

/** Korean magnitudes: "3만", "3만 9천", "1.5만", "1억 2천만". */
export const KO_COMPOUND = String.raw`(?:${NUM})\s?[백천만억]+(?:\s?(?:${NUM})\s?[백천만억]+)*`;

/** Korean currency words, written after the number ("39,000원", "39달러"). */
export const KO_CURRENCIES: Record<string, readonly string[]> = {
  원: ["KRW"],
  달러: DOLLARS,
  불: DOLLARS,
  유로: ["EUR"],
  엔: ["JPY"],
  파운드: ["GBP"],
  위안: ["CNY"],
};
// Loanwords that start with one of them: 원데이 (one-day), 원피스, 불가 (not allowed), 엔진.
export const KO_CURRENCY = "원(?!데이|룸|피스|두)|달러|불(?!가|편|만|법|량)|유로|엔(?!진|터|딩)|파운드|위안";
// After digits 불만 is "only dollars" ("39불만 내세요"), not 불만 (complaint).
export const KO_CURRENCY_AFTER_DIGITS = "원(?!데이|룸|피스|두)|달러|불(?!가|편|법|량)|유로|엔(?!진|터|딩)|파운드|위안";
// 프로 is a percent, but not in 프로젝트, 프로그램 or 프로모션.
export const KO_PERCENT = "퍼센트|프로(?!젝트|그램|모션|필|세스|듀서)";

export const WEEKDAYS_KO = "일월화수목금토";
export const WEEKDAY_KO = String.raw`(?:\s?\(([일월화수목금토])(?:요일)?\))?`;

// Sino-Korean numerals, read only before money, a percent or a counter ("삼만원", "만 원", "이십 퍼센트", "백 명").
// A space may follow 만 or 억, as in "삼만 오천 원".
export const KO_SINO = String.raw`[일이삼사오육칠팔구십백천만억]+(?:(?<=[만억])\s[일이삼사오육칠팔구십백천만억]+)*`;
export const KO_SINO_DIGITS: Record<string, number> = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
// Counters a Sino-Korean number comes before: 백 명, 천 개, 삼십 분.
// Not 가지: 오만 가지 and 천 가지 are figures of speech.
export const KO_SINO_COUNTERS = "명|개월|개|분|장|권|병|잔|회|곳|년|시간|주년|주|번|배|일|층";
// What may follow such a counter, so 억만장자 (billionaire) and 이십대 are not counts.
export const KO_AFTER_COUNTER = "이|가|을|를|은|는|의|도|만|에|과|와|으로|로|씩|째|까지|부터|이상|이하|이내|동안|간|당|한정|돌파|넘게|가량|정도|선착순|무료|할인";
// Native numerals, read only before a counter, since 세, 네, 한 and 열 are words too (세일, 네, 한국).
export const KO_NATIVE: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };
export const KO_NATIVE_TENS: Record<string, number> = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40, 쉰: 50, 예순: 60, 일흔: 70, 여든: 80, 아흔: 90 };
// Not 번째 (second, third): ordinals in words are not read, in English either.
export const KO_NATIVE_COUNTERS = "달|개월|가지|개|명|번(?!째)|시간|주(?![세시셔신])|해|장|권|병|잔|분|배|사람|살";
// 한 번 (once), 한 해 (the year), 한 주 (the week), 한 분 한 분 and 한 배 are set phrases more than counts.
export const KO_SET_PHRASES = new Set(["번", "해", "주", "분", "사람", "배"]);
// People and servings ("두 분이 함께", "한 잔에 6,500원") are counted as a limit only: "세 명까지", "열 분 한정".
export const KO_PEOPLE_COUNTERS = new Set(["명", "분", "사람", "잔", "살"]);
export const KO_LIMIT_AFTER = /^\s?(?:까지|이상|이하|이내|한정|선착순|무료|당|씩|만|에게|부터)/;
export const KO_LIMIT_BEFORE = /(?:선착순|최대|최소|단|딱|총|매일|하루)\s?$/;
export const KO_DAYS: Record<string, number> = { 이틀: 2, 사흘: 3, 나흘: 4, 닷새: 5, 엿새: 6 };
// Months as Sino-Korean words. Not 일월 or 이월, which are also "sun and moon" and "carried over" (이월상품).
export const KO_MONTH_WORDS: Record<string, number> = { 삼: 3, 사: 4, 오: 5, 유: 6, 칠: 7, 팔: 8, 구: 9, 시: 10, 십일: 11, 십이: 12 };

/**
 * "3만 9천" is 39,000, "1억 2천만" is 120,000,000 and "삼만 오천" is 35,000:
 * 십, 백 and 천 build a group that 만 or 억 multiplies.
 */
export function koreanValue(text: string): number {
  let total = 0;
  let group = 0;
  let current = 0;
  for (const [, digits, word, unit] of text.matchAll(/(\d[\d,]*(?:\.\d+)?)|([일이삼사오육칠팔구])|([십백천만억])/g)) {
    if (digits) {
      current = number(digits);
    } else if (word) {
      current = KO_SINO_DIGITS[word]!;
    } else if (unit === "만" || unit === "억") {
      total += (group + current || 1) * (unit === "만" ? 1e4 : 1e8);
      group = 0;
      current = 0;
    } else {
      group += (current || 1) * (unit === "십" ? 10 : unit === "백" ? 100 : 1000);
      current = 0;
    }
  }
  return total + group + current;
}

export const weekdayKo = (name: string | undefined) => (name ? WEEKDAYS_KO.indexOf(name) : null);

// Korean native numerals count only before a counter word ("세 달", "두 가지"),
// so a syllable inside another word ("세일") is not read as a number.
const KO_NUMBER_WORDS: Record<string, number> = {
  한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10,
};
// No 일: native numerals rarely count days, and "세일" (sale) would read as three.
const KO_COUNTERS = "달|개월|가지|개|명|번|시간|주|해|장|권|병|잔|분";

/** Numbers a Korean fact writes as words ("세 달", "이틀"), for backing copy that writes them in digits. */
export function koNumberWords(text: string): number[] {
  const found: number[] = [];
  const korean = new RegExp(`(?<![가-힣])(${Object.keys(KO_NUMBER_WORDS).join("|")})\\s?(?:${KO_COUNTERS})`, "g");
  for (const [, word] of text.matchAll(korean)) found.push(KO_NUMBER_WORDS[word!]!);
  for (const [, word] of text.matchAll(new RegExp(`(?<![가-힣])(${Object.keys(KO_DAYS).join("|")})`, "g"))) found.push(KO_DAYS[word!]!);
  return found;
}

// ---------------------------------------------------------------- passes, in the order index.ts runs them

/** The end of a range of days: "3월 1일~31일", "3월 1~31일". */
export const koDayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<=(\d{1,2})\s?월\s?(\d{1,2})\s?일?${RANGE})(\d{1,2})\s?일`, "g"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(null, Number(m[1]), Number(m[3])) : null),
  },
  {
    pattern: new RegExp(String.raw`(?<!\d)(\d{1,2})\s?월\s?(\d{1,2})(?=${RANGE}(\d{1,2})\s?일)`, "g"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(null, Number(m[1]), Number(m[2])) : null),
  },
];

/** 2027년 3월 31일, 3월 31일(수). */
export const koDates: Pass[] = [
  // 2027년 3월 31일, 3월 31일(수)
  {
    pattern: new RegExp(String.raw`(?<!\d)(?:(\d{4})\s?년\s?)?(\d{1,2})\s?월\s?(\d{1,2})\s?일${WEEKDAY_KO}`, "g"),
    claim: (m) => date(yearOf(m[1]), Number(m[2]), Number(m[3]), weekdayKo(m[4])),
  },
];

/** 3.31(수): the weekday tells it apart from the decimal 3.31. */
export const koDotWeekdayDates: Pass[] = [
  // 3.31(수): the weekday tells it apart from the decimal 3.31.
  {
    pattern: /(?<!\d)(?<!\d\.)(\d{1,2})\.(\d{1,2})\s?\(([일월화수목금토])(?:요일)?\)/g,
    claim: (m) => date(null, Number(m[1]), Number(m[2]), weekdayKo(m[3])),
  },
];

/** 월~금. */
export const koWeekdayRanges: Pass[] = [
  {
    pattern: /(?<![가-힣0-9])([일월화수목금토])(?:요일)?\s*[-~–—〜]\s*([일월화수목금토])(?:요일|(?![가-힣]))/g,
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayKo(m[1])!, weekdayKo(m[2])!) }),
  },
];

/** 토·일, 월/수/금. */
export const koWeekdayLists: Pass[] = [
  {
    pattern: /(?<![가-힣0-9])[일월화수목금토](?:요일)?(?:\s?[·・/]\s?[일월화수목금토](?:요일)?)+(?![가-힣])/g,
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(/([일월화수목금토])(?:요일)?/g)].map(([, day]) => weekdayKo(day)!) }),
  },
];

/** 금요일, (금). */
export const koWeekdays: Pass[] = [
  { pattern: /(?<![가-힣])([일월화수목금토])요일/g, claim: (m) => ({ kind: "weekday", days: [weekdayKo(m[1])!] }) },
  // (금) on its own, as in "~ (금) 마감".
  { pattern: /\(([일월화수목금토])\)/g, claim: (m) => ({ kind: "weekday", days: [weekdayKo(m[1])!] }) },
];

/** 3월까지, 1~3월, 삼월. */
export const koMonths: Pass[] = [
  // 3월까지, 1~3월 (not 3개월, a number of months).
  {
    pattern: /(?<![\d.,])(\d{1,2})(?:\s?[-~–—〜]\s?(\d{1,2}))?\s?월(?!요일)/g,
    claim: (m) => {
      const months = [m[1], m[2]].filter((raw) => raw !== undefined).map(Number);
      return months.every((month) => month >= 1 && month <= 12) ? { kind: "month", months } : null;
    },
  },
  // 삼월, 시월 (not 구월동, a place).
  {
    pattern: new RegExp(`(?<![가-힣])(${Object.keys(KO_MONTH_WORDS).join("|")})월(?=$|[^가-힣]|까지|에|부터|말|초|중|한정|의|은|는|이|도|을|를)`, "g"),
    claim: (m) => ({ kind: "month", months: [KO_MONTH_WORDS[m[1]!]!] }),
  },
];

/** 31일까지. */
export const koDays: Pass[] = [
  // Not a span of days: 구매 후 14일까지 (within 14 days of buying), 최대 30일까지.
  { pattern: /(?<![\d.,~–—-])(?<!(?:후|최대|최소|약|내)\s?)(\d{1,2})\s?일(?=\s?(?:까지|부터|마감))/g, claim: (m) => dayOfMonth(Number(m[1])) },
];

/** 39,000원, 3만 9천원, 1.5만원, 39달러. */
export const koAmounts: Pass[] = [
  // 39,000원, 3만 9천원, 1.5만원, 3만 원, 39달러
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(?:${KO_COMPOUND}(?:\s?(?:${NUM}))?|(?:${NUM}))\s?(${KO_CURRENCY_AFTER_DIGITS})`, "g"),
    claim: (m) => amount(koreanValue(m[0]), KO_CURRENCIES[m[1]!]),
  },
];

/** 반값, 반액, 절반 가격: 50%. */
export const koHalf: Pass[] = [
  { pattern: /(?<![가-힣])(?:반값|반액|절반\s?(?:가격|값))/g, claim: () => ({ kind: "percent", value: 50 }) },
];

/** Sino-Korean and native numbers in words: 삼만원, 백 명, 천만 관객, 두 가지, 이틀. */
export const koWords: Pass[] = [
  // 만 원, 삼만원, 오천 원, 이십 퍼센트, 오십 프로.
  {
    pattern: new RegExp(String.raw`(?<![가-힣])(${KO_SINO})\s?(?:(${KO_CURRENCY})|(${KO_PERCENT}))`, "g"),
    claim: (m) => {
      // A lone digit word is usually part of another word: 사원 (employee), 구원 (rescue), 이 프로 (this show).
      const magnitude = /[십백천만억]/.test(m[1]!);
      if (m[2] !== undefined) return magnitude ? amount(koreanValue(m[1]!), KO_CURRENCIES[m[2]]) : null;
      return magnitude || m[3] === "퍼센트" ? { kind: "percent", value: koreanValue(m[1]!) } : null;
    },
  },
  // 백 명, 천 개, 삼백명, 이십 년.
  {
    pattern: new RegExp(String.raw`(?<![가-힣\d.,])(${KO_SINO})(\s?)(${KO_SINO_COUNTERS})(?:(?![가-힣])|(?=${KO_AFTER_COUNTER}))`, "g"),
    claim: (m) => {
      const [, numeral = "", space] = m;
      if (!/[십백천만억]/.test(numeral)) return null;
      // A lone 십, 백, 천 or 만 glued to a counter is usually a word: 만개 (in full bloom), 십분 (fully), 백분율.
      return numeral.length === 1 && !space ? null : { kind: "number", value: koreanValue(numeral) };
    },
  },
  // 천만 관객, 백만 고객: a large round number as a word of its own. Not 천만에요 or 억만장자, glued to the next
  // word, nor 오만 (arrogance) or 이만 ("that's all"), which have no 십, 백 or 천.
  { pattern: /(?<![가-힣\d.,])[일이삼사오육칠팔구]*[십백천][일이삼사오육칠팔구십백천]*[만억](?=\s)/g, claim: (m) => ({ kind: "number", value: koreanValue(m[0]) }) },
  // 두 가지, 세 달, 한 달, 열두 개, 스무 명, 서른 명.
  {
    pattern: new RegExp(
      String.raw`(?<![가-힣])((?:${Object.keys(KO_NATIVE_TENS).join("|")})?(?:${Object.keys(KO_NATIVE).join("|")})|${Object.keys(KO_NATIVE_TENS).join("|")})\s?(${KO_NATIVE_COUNTERS})`,
      "g",
    ),
    claim: (m) => {
      const [, numeral = "", counter = ""] = m;
      if (numeral === "한" && KO_SET_PHRASES.has(counter)) return null;
      if (KO_PEOPLE_COUNTERS.has(counter)) {
        const after = m.input.slice(m.index + m[0].length);
        const before = m.input.slice(Math.max(0, m.index - 8), m.index);
        if (!KO_LIMIT_AFTER.test(after) && !KO_LIMIT_BEFORE.test(before)) return null;
      }
      const tens = Object.keys(KO_NATIVE_TENS).find((word) => numeral.startsWith(word));
      return { kind: "number", value: (tens ? KO_NATIVE_TENS[tens]! : 0) + (KO_NATIVE[numeral.slice(tens?.length ?? 0)] ?? 0) };
    },
  },
  // 이틀 (two days), 사흘 (three days).
  { pattern: new RegExp(`(?<![가-힣])(${Object.keys(KO_DAYS).join("|")})`, "g"), claim: (m) => ({ kind: "number", value: KO_DAYS[m[1]!]! }) },
];
