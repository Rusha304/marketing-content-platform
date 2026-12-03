import { describe, expect, it } from "vitest";
import type { FactValue } from "@/lib/campaigns/model";
import { extractClaims, unmatchedClaims, type Known } from "@/lib/facts/verify";

// The claim check in Spanish, Japanese, Chinese and Hindi: each language's
// money, discounts, dates and numbers in words are read, backed by the same
// facts as English copy, and anything it cannot back is flagged.

let id = 0;
const fact = (partial: Partial<FactValue> & Pick<FactValue, "attribute" | "valueText">): FactValue => ({
  id: `f${id++}`,
  subject: "Spring sale",
  valueNumber: null,
  currency: null,
  valueDate: null,
  ...partial,
});
const claims = (text: string, language: string) => extractClaims(text, { language }).map((claim) => `${claim.kind}:${claim.text}`);
const unbacked = (text: string, facts: FactValue[], language: string, texts: string[] = []) =>
  unmatchedClaims([{ field: "caption", text }], { facts, texts } satisfies Known, { language }).map((claim) => claim.text);

const TWENTY_OFF = fact({ attribute: "discount", valueText: "20% off", valueNumber: 20 });
const END = fact({ attribute: "promo_end_date", valueText: "March 31, 2027", valueDate: "2027-03-31" });
const WEEKDAYS = fact({ attribute: "hours", subject: "Studio", valueText: "Monday to Friday" });

describe.each([
  ["es", "20 % de descuento"],
  ["es", "Veinte por ciento de descuento"],
  ["ja", "20%オフ"],
  ["ja", "2割引"],
  ["ja", "二割引き"],
  ["ja", "20パーセントオフ"],
  ["zh-Hans", "8折"],
  ["zh-Hans", "打八折"],
  ["zh-Hans", "百分之二十的折扣"],
  ["hi", "20% की छूट"],
  ["hi", "20 प्रतिशत छूट"],
  ["hi", "२०% की छूट"],
  ["hi", "बीस प्रतिशत छूट"],
])("a 20%% discount in %s: %s", (language, text) => {
  it("is backed by the fact that says 20% off, in any language", () => {
    expect(unbacked(text, [TWENTY_OFF], language)).toEqual([]);
  });
  it("is flagged when no fact says it", () => {
    expect(unbacked(text, [], language)).toHaveLength(1);
  });
});

describe("discount idioms are read as what they take off, not what they say", () => {
  it.each([
    ["zh-Hans", "7折", 30],
    ["zh-Hans", "8.5折", 15],
    ["zh-Hans", "85折", 15],
    ["zh-Hans", "七五折", 25],
    ["zh-Hans", "五折", 50],
    ["zh-Hans", "半价", 50],
    ["ja", "3割引", 30],
    ["ja", "1割", 10],
    ["ja", "半額", 50],
    ["es", "a mitad de precio", 50],
    ["hi", "आधी कीमत पर", 50],
  ])("%s %s is %i%% off", (language, text, off) => {
    expect(unbacked(text, [fact({ attribute: "discount", valueText: `${off}% off`, valueNumber: off })], language)).toEqual([]);
    expect(unbacked(text, [TWENTY_OFF], language)).toHaveLength(off === 20 ? 0 : 1);
  });
});

describe("money", () => {
  it.each([
    ["es", "1.299,99 €", { valueText: "€1,299.99", valueNumber: 1299.99, currency: "EUR" }],
    ["es", "129.999,50 US$", { valueText: "$129,999.50", valueNumber: 129999.5, currency: "USD" }],
    ["es", "Desde 1299 €", { valueText: "€1,299", valueNumber: 1299, currency: "EUR" }],
    ["es", "5 mil euros", { valueText: "€5,000", valueNumber: 5000, currency: "EUR" }],
    ["es", "39 dólares", { valueText: "$39", valueNumber: 39, currency: "USD" }],
    ["ja", "1,299円", { valueText: "¥1,299", valueNumber: 1299, currency: "JPY" }],
    ["ja", "￥1,299", { valueText: "1,299円", valueNumber: 1299, currency: "JPY" }],
    ["ja", "1万2千円", { valueText: "¥12,000", valueNumber: 12000, currency: "JPY" }],
    ["ja", "三千円", { valueText: "¥3,000", valueNumber: 3000, currency: "JPY" }],
    ["ja", "元 1,299", { valueText: "1,299元", valueNumber: 1299, currency: "CNY" }],
    ["zh-Hans", "1,299元", { valueText: "¥1,299", valueNumber: 1299, currency: "CNY" }],
    ["zh-Hans", "3.5万元", { valueText: "35,000元", valueNumber: 35000, currency: "CNY" }],
    ["zh-Hans", "两万块", { valueText: "20,000元", valueNumber: 20000, currency: "CNY" }],
    ["zh-Hans", "RMB 1,299", { valueText: "1,299元", valueNumber: 1299, currency: "CNY" }],
    ["hi", "₹1,29,999", { valueText: "₹129,999", valueNumber: 129999, currency: "INR" }],
    ["hi", "रु 499", { valueText: "₹499", valueNumber: 499, currency: "INR" }],
    ["hi", "1,299 रुपये", { valueText: "₹1,299", valueNumber: 1299, currency: "INR" }],
    ["hi", "₹1.5 लाख", { valueText: "₹150,000", valueNumber: 150000, currency: "INR" }],
  ] as const)("%s %s is backed by the price, and not by another", (language, text, price) => {
    expect(unbacked(text, [fact({ attribute: "price", ...price })], language)).toEqual([]);
    expect(unbacked(text, [fact({ attribute: "price", ...price, valueText: "x", valueNumber: price.valueNumber + 1 })], language)).toHaveLength(1);
  });

  it("keeps the currency: yen are not yuan, and rupees not dollars", () => {
    expect(unbacked("1,299円", [fact({ attribute: "price", valueText: "1,299元", valueNumber: 1299, currency: "CNY" })], "ja")).toEqual(["1,299円"]);
    expect(unbacked("₹499", [fact({ attribute: "price", valueText: "$499", valueNumber: 499, currency: "USD" })], "hi")).toEqual(["₹499"]);
  });

  it("reads an amount with a currency code the Spanish way in Spanish copy only", () => {
    const won = fact({ attribute: "price", valueText: "₩39,000", valueNumber: 39000, currency: "KRW" });
    expect(unbacked("39.000 KRW", [won], "es")).toEqual([]);
    expect(unbacked("129.999,50 INR", [fact({ attribute: "price", valueText: "₹129,999.50", valueNumber: 129999.5, currency: "INR" })], "es")).toEqual([]);
    // In English 1.500 USD is a dollar and a half.
    expect(unbacked("1.500 USD", [fact({ attribute: "price", valueText: "$1.50", valueNumber: 1.5, currency: "USD" })], "en")).toEqual([]);
  });

  it("reads a decimal comma before a percent as one number", () => {
    const five = fact({ attribute: "discount", valueText: "5% off", valueNumber: 5 });
    expect(unbacked("12,5 % de descuento", [five], "es")).toEqual(["12,5 %"]);
    expect(unbacked("12,5 % de descuento", [fact({ attribute: "discount", valueText: "12.5% off", valueNumber: 12.5 })], "es")).toEqual([]);
  });

  it("ends a link at the danda", () => {
    const terms = fact({ attribute: "other", subject: "Details", valueText: "see https://example.test/terms" });
    expect(unbacked("विवरण: https://example.test/terms।", [terms], "hi")).toEqual([]);
  });

  it("reads a Spanish thousands dot as thousands only beside a currency", () => {
    expect(claims("1.299 €", "es")).toEqual(["amount:1.299 €"]);
    expect(unbacked("1.299 €", [fact({ attribute: "price", valueText: "€1.30", valueNumber: 1.299, currency: "EUR" })], "es")).toEqual(["1.299 €"]);
  });
});

describe("dates", () => {
  it.each([
    ["es", "Hasta el 31 de marzo de 2027"],
    ["es", "Miércoles, 31 de marzo de 2027"],
    ["es", "del 31 de marzo del 2027"],
    ["ja", "2027年3月31日(水)まで"],
    ["ja", "3月31日（水曜日）"],
    ["zh-Hans", "2027年3月31日星期三截止"],
    ["zh-Hans", "3月31号前"],
    ["zh-Hans", "三月三十一日"],
    ["hi", "31 मार्च 2027 तक"],
    ["hi", "बुधवार, 31 मार्च 2027"],
    ["hi", "३१ मार्च २०२७ तक"],
  ])("%s %s is backed by the end date", (language, text) => {
    expect(unbacked(text, [END], language)).toEqual([]);
    expect(unbacked(text, [], language)).not.toEqual([]);
  });

  it("checks the weekday written beside a date", () => {
    expect(unbacked("2027年3月31日(木)", [END], "ja")).toEqual(["2027年3月31日(木)"]);
    expect(unbacked("2027年3月31日星期四", [END], "zh-Hans")).toEqual(["2027年3月31日星期四"]);
    expect(unbacked("Jueves, 31 de marzo de 2027", [END], "es")).toEqual(["Jueves, 31 de marzo de 2027"]);
    expect(unbacked("गुरुवार, 31 मार्च 2027", [END], "hi")).toEqual(["गुरुवार, 31 मार्च 2027"]);
  });

  it("gives the start of a range of days the end's month", () => {
    const start = fact({ attribute: "promo_start_date", valueText: "March 1, 2027", valueDate: "2027-03-01" });
    for (const [language, text] of [
      ["es", "Del 1 al 31 de marzo de 2027"],
      ["ja", "3月1日～31日"],
      ["zh-Hans", "3月1日至31日"],
      ["hi", "1 से 31 मार्च 2027"],
    ] as const) {
      expect(unbacked(text, [start, END], language)).toEqual([]);
      expect(unbacked(text, [END], language)).toHaveLength(1);
    }
  });

  it("reads months and days standing alone", () => {
    expect(claims("Hasta marzo", "es")).toEqual(["date:marzo"]);
    expect(claims("3月まで", "ja")).toEqual(["date:3月"]);
    expect(claims("31日まで", "ja")).toEqual(["date:31日"]);
    expect(claims("मार्च तक", "hi")).toEqual(["date:मार्च"]);
    expect(claims("31 तारीख तक", "hi")).toEqual(["date:31 तारीख"]);
    expect(unbacked("Hasta marzo; 3月まで; मार्च तक", [END], "es")).toEqual([]);
  });

  it("does not read a number of months as a month", () => {
    expect(claims("3ヶ月", "ja")).toEqual(["number:3"]);
    expect(claims("3个月", "zh-Hans")).toEqual(["number:3"]);
  });

  it("reads 3/4 the way the post's language writes dates", () => {
    const april = fact({ attribute: "promo_end_date", valueText: "3 April 2027", valueDate: "2027-04-03" });
    const march = fact({ attribute: "promo_end_date", valueText: "March 4, 2027", valueDate: "2027-03-04" });
    expect(unbacked("Hasta el 3/4/2027", [april], "es")).toEqual([]);
    expect(unbacked("Hasta el 3/4/2027", [march], "es")).toEqual(["3/4/2027"]);
    expect(unbacked("3/4/2027 तक", [april], "hi")).toEqual([]);
    expect(unbacked("Until 3/4/2027", [march], "en")).toEqual([]);
    expect(unbacked("3/4/2027まで", [march], "ja")).toEqual([]);
    // 31/3 can only be day first, in any language.
    expect(unbacked("Until 31/3/2027", [END], "en")).toEqual([]);
  });
});

describe("weekdays", () => {
  it.each([
    ["es", "De lunes a viernes"],
    ["ja", "月〜金"],
    ["ja", "月曜日から金曜日"],
    ["zh-Hans", "周一至周五"],
    ["zh-Hans", "星期一到星期五"],
    ["hi", "सोमवार से शुक्रवार तक"],
  ])("%s %s is backed by Monday to Friday", (language, text) => {
    expect(unbacked(text, [WEEKDAYS], language)).toEqual([]);
  });

  it.each([
    ["es", "Sábados y domingos"],
    ["ja", "土日"],
    ["ja", "土・日"],
    ["zh-Hans", "星期六和星期日"],
    ["hi", "शनिवार और रविवार"],
  ])("%s %s (the weekend) is not backed by Monday to Friday", (language, text) => {
    expect(unbacked(text, [WEEKDAYS], language)).toHaveLength(1);
    expect(unbacked(text, [fact({ attribute: "hours", valueText: "Saturday and Sunday" })], language)).toEqual([]);
  });
});

describe("numbers in words", () => {
  const threeDays = fact({ attribute: "terms", valueText: "3 days only" });
  it.each([
    ["ja", "三日間限定"],
    ["zh-Hans", "仅限三天"],
    ["es", "Solo tres días"],
    ["hi", "सिर्फ़ तीन दिन"],
  ])("%s %s is a count a fact must back", (language, text) => {
    expect(unbacked(text, [threeDays], language)).toEqual([]);
    expect(unbacked(text, [], language)).toHaveLength(1);
  });

  it("reads a large round number as a claim on its own", () => {
    expect(claims("百万用户的选择", "zh-Hans")).toEqual(["number:百万"]);
    expect(claims("10万人が利用", "ja")).toEqual(["number:10万"]);
  });

  it("counts people only as a limit", () => {
    expect(claims("二人で", "ja")).toEqual([]);
    expect(claims("先着十名様", "ja")).toEqual(["number:十名様"]);
    expect(claims("限三人", "zh-Hans")).toEqual(["number:三人"]);
  });
});

describe("words that only look like numbers are not claims", () => {
  it.each([
    ["ja", "一緒に楽しもう"],
    ["ja", "十分に注意してください"],
    ["ja", "一人でも気軽に"],
    ["zh-Hans", "一个好消息"],
    ["zh-Hans", "千万不要错过"],
    ["zh-Hans", "万一下雨"],
    ["zh-Hans", "统一价格"],
    ["zh-Hans", "两周一次的课程"],
    ["es", "Un día para recordar"],
    ["hi", "एक नया अनुभव"],
  ])("%s %s", (language, text) => {
    const found = claims(text, language);
    // 两周 counts two weeks, which a fact must back; nothing else here is a claim.
    expect(found.filter((claim) => claim !== "number:两周")).toEqual([]);
  });
});

describe("numbers the check once misread", () => {
  it("reads Spanish thousands, decimals and millions in Spanish copy", () => {
    const ten = fact({ attribute: "discount", valueText: "10% off", valueNumber: 10 });
    expect(unbacked("10.000 clientes", [ten], "es")).toEqual(["10.000"]);
    expect(unbacked("10.000 clientes", [fact({ attribute: "other", valueText: "10,000 customers", valueNumber: 10000 })], "es")).toEqual([]);
    expect(unbacked("2 millones de clientes", [fact({ attribute: "other", valueText: "2x1", valueNumber: 2 })], "es")).toEqual(["2 millones"]);
    expect(unbacked("39,5 kilos", [fact({ attribute: "other", valueText: "39.5 kg", valueNumber: 39.5 })], "es")).toEqual([]);
  });

  it("reads Hindi thousands after digits, with or without the nukta", () => {
    const fifty = fact({ attribute: "price", valueText: "₹50", valueNumber: 50, currency: "INR" });
    expect(unbacked("₹50 हज़ार", [fifty], "hi")).toEqual(["₹50 हज़ार"]);
    expect(unbacked("50 हजार ग्राहक", [fact({ attribute: "discount", valueText: "50% off", valueNumber: 50 })], "hi")).toEqual(["50 हजार"]);
    expect(unbacked("₹50 हज़ार", [fact({ attribute: "price", valueText: "₹50,000", valueNumber: 50000, currency: "INR" })], "hi")).toEqual([]);
  });

  it("reads Hindi numbers in words to a hundred, and flags a word it cannot read", () => {
    expect(unbacked("बारह प्रतिशत की छूट", [], "hi")).toEqual(["बारह प्रतिशत"]);
    expect(unbacked("पैंतालीस फ़ीसदी", [fact({ attribute: "discount", valueText: "45% off", valueNumber: 45 })], "hi")).toEqual([]);
    expect(unbacked("एक लाख रुपये", [fact({ attribute: "price", valueText: "₹1,00,000", valueNumber: 100000, currency: "INR" })], "hi")).toEqual([]);
    expect(unbacked("कई लाख रुपये", [fact({ attribute: "price", valueText: "₹1,00,000", valueNumber: 100000, currency: "INR" })], "hi")).toEqual(["कई लाख रुपये"]);
  });

  it("keeps every mark a Devanagari letter carries", () => {
    expect(claims("पाँच सौ रुपये", "hi")).toEqual(["amount:पाँच सौ रुपये"]);
  });

  it("reads 割 with 分 as one discount", () => {
    expect(unbacked("2割5分引き", [TWENTY_OFF, fact({ attribute: "promo_end_date", valueText: "May 5", valueDate: "2027-05-05" })], "ja")).toEqual(["2割5分"]);
    expect(unbacked("二割五分引き", [fact({ attribute: "discount", valueText: "25% off", valueNumber: 25 })], "ja")).toEqual([]);
  });

  it("reads a long run of dotted numbers in a moment", () => {
    for (const text of ["1.0".repeat(200) + "x", "1.000".repeat(200) + "x", "한1.0.".repeat(200)]) {
      const start = performance.now();
      unbacked(text, [], "en");
      expect(performance.now() - start).toBeLessThan(2000);
    }
  });
});

describe("adversarial copy", () => {
  it("reads full-width, Devanagari and hidden characters as they look", () => {
    expect(unbacked("２０％ＯＦＦ", [TWENTY_OFF], "ja")).toEqual([]);
    expect(unbacked("२०% की छूट", [TWENTY_OFF], "hi")).toEqual([]);
    expect(unbacked("2​0 % de descuento", [TWENTY_OFF], "es")).toEqual([]);
    expect(unbacked("２５％ＯＦＦ", [TWENTY_OFF], "ja")).toEqual(["２５％"]);
  });

  it("flags any digit it cannot place, in any script", () => {
    expect(unbacked("限时8天特惠", [], "zh-Hans")).toEqual(["8"]);
    expect(unbacked("Oferta 7x", [], "es")).toEqual(["7"]);
    expect(unbacked("केवल ५ दिन", [], "hi")).toEqual(["५"]);
  });

  it("does not let a wrong idiom pass as the right one", () => {
    // 2折 is 80% off, not 20%.
    expect(unbacked("2折", [TWENTY_OFF], "zh-Hans")).toEqual(["2折"]);
    // 8割引 is 80% off.
    expect(unbacked("8割引", [TWENTY_OFF], "ja")).toEqual(["8割"]);
  });
});

describe("forms a second review found unread", () => {
  const inr = (valueNumber: number) => fact({ attribute: "price", valueText: `₹${valueNumber}`, valueNumber, currency: "INR" });
  const cny = (valueNumber: number) => fact({ attribute: "price", valueText: `¥${valueNumber}`, valueNumber, currency: "CNY" });
  const eur = (valueNumber: number) => fact({ attribute: "price", valueText: `€${valueNumber}`, valueNumber, currency: "EUR" });
  const off = (valueNumber: number) => fact({ attribute: "discount", valueText: `${valueNumber}% off`, valueNumber });

  it.each([
    ["सिर्फ़ डेढ़ सौ रुपये में", 100, 150],
    ["ढाई हज़ार रुपये", 1000, 2500],
    ["साढ़े चार सौ रुपये", 400, 450],
    ["पौने दो सौ रुपये", 200, 175],
    ["साढ़े 3 लाख रुपये", 300000, 350000],
  ])("Hindi %s is the whole amount", (text, wrong, right) => {
    expect(unbacked(text, [inr(wrong)], "hi")).not.toEqual([]);
    expect(unbacked(text, [inr(right)], "hi")).toEqual([]);
  });

  it("reads साढ़े before a percentage", () => {
    expect(unbacked("साढ़े पाँच प्रतिशत की छूट", [off(5)], "hi")).not.toEqual([]);
    expect(unbacked("साढ़े पाँच प्रतिशत की छूट", [off(5.5)], "hi")).toEqual([]);
  });

  it("reads Spanish millions with a thousands dot or in words", () => {
    expect(unbacked("1.500 millones de euros", [eur(1.5e6)], "es")).not.toEqual([]);
    expect(unbacked("1.500 millones de euros", [eur(1.5e9)], "es")).toEqual([]);
    expect(unbacked("Premio de un millón de euros", [eur(500000)], "es")).not.toEqual([]);
    expect(unbacked("Premio de un millón de euros", [eur(1e6)], "es")).toEqual([]);
    expect(unbacked("dos millones de clientes", [], "es")).not.toEqual([]);
    expect(unbacked("¡Mil gracias!", [], "es")).toEqual([]);
  });

  it("reads the Spanish article before a number as an article", () => {
    expect(unbacked("hasta un diecinueve por ciento de descuento", [off(20)], "es")).not.toEqual([]);
    expect(unbacked("hasta un diecinueve por ciento de descuento", [off(19)], "es")).toEqual([]);
  });

  it("reads a Spanish ordinal day as part of the date", () => {
    const facts = [
      fact({ attribute: "promo_start_date", valueText: "March 1, 2027", valueDate: "2027-03-01" }),
      fact({ attribute: "promo_end_date", valueText: "April 30, 2027", valueDate: "2027-04-30" }),
    ];
    expect(unbacked("Válido hasta el 1º de abril de 2027", facts, "es")).not.toEqual([]);
    expect(unbacked("Válido hasta el 1.º de abril de 2027", facts, "es")).not.toEqual([]);
    expect(unbacked("Válido hasta el 30 de abril de 2027", facts, "es")).toEqual([]);
  });

  it.each([
    ["9块9包邮", 9, 9.9],
    ["九块九包邮", 9, 9.9],
    ["两块五一斤", 2, 2.5],
    ["9元9角", 9, 9.9],
    ["一元秒杀", 9.9, 1],
  ])("Chinese %s keeps its tenths", (text, wrong, right) => {
    expect(unbacked(text, [cny(wrong)], "zh-Hans")).not.toEqual([]);
    expect(unbacked(text, [cny(right)], "zh-Hans")).toEqual([]);
  });

  it("does not read five yuan a portion as 5.1 yuan", () => {
    expect(unbacked("5元1份", [cny(5), fact({ attribute: "other", valueText: "1 portion", valueNumber: 1 })], "zh-Hans")).toEqual([]);
  });

  it("reads percentages in Han numerals, and 成 as tenths", () => {
    expect(unbacked("五パーセントオフ", [off(10)], "ja")).not.toEqual([]);
    expect(unbacked("五%オフ", [off(5)], "ja")).toEqual([]);
    expect(unbacked("二十パーセントオフ", [off(30), fact({ attribute: "other", valueText: "Limited to 20 seats", valueNumber: 20 })], "ja")).not.toEqual([]);
    expect(unbacked("全场减三成", [TWENTY_OFF], "zh-Hans")).not.toEqual([]);
    expect(unbacked("全场减三成", [off(30)], "zh-Hans")).toEqual([]);
    expect(unbacked("七成新", [], "zh-Hans")).toEqual([]);
  });
});
