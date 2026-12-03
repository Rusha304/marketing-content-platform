import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mockExtractFacts } from "@/lib/ai/mock";
import { ruleBasedReading } from "@/lib/facts/crosscheck";
import { readHtml } from "@/lib/ingest/html";

// The offline extractor reads the same forms the claim check reads, in every
// content language, and its facts pass the rule-based second reading.

const read = (content: string) => mockExtractFacts([{ ordinal: 0, content }]).map(({ attribute, valueText, valueNumber, currency, valueDate }) => ({ attribute, valueText, valueNumber, currency, valueDate }));

describe("reading facts", () => {
  it("in Spanish, from the fixture page", () => {
    const page = readHtml(readFileSync("tests/fixtures/primavera.html", "utf8"), "https://estudio.example.test/primavera");
    const facts = read(page.pages.map((p) => p.text).join("\n"));
    expect(facts).toEqual(
      expect.arrayContaining([
        { attribute: "price", valueText: "25 €", valueNumber: 25, currency: "EUR", valueDate: null },
        { attribute: "price", valueText: "199,90 €", valueNumber: 199.9, currency: "EUR", valueDate: null },
        { attribute: "discount", valueText: "20 %", valueNumber: 20, currency: null, valueDate: null },
        { attribute: "promo_end_date", valueText: "31 de octubre de 2027", valueNumber: null, currency: null, valueDate: "2027-10-31" },
        { attribute: "contact", valueText: "hola@estudio.example.test", valueNumber: null, currency: null, valueDate: null },
      ]),
    );
  });

  it("in Japanese", () => {
    expect(read("春のセール：2割引。プロプラン：1,299円。2027年3月31日まで。")).toEqual(
      expect.arrayContaining([
        { attribute: "price", valueText: "1,299円", valueNumber: 1299, currency: "JPY", valueDate: null },
        { attribute: "discount", valueText: "2割引", valueNumber: 20, currency: null, valueDate: null },
        { attribute: "promo_end_date", valueText: "2027年3月31日", valueNumber: null, currency: null, valueDate: "2027-03-31" },
      ]),
    );
  });

  it("in Chinese", () => {
    expect(read("春季特惠：8折。专业版：1,299元。2027年3月31日截止。")).toEqual(
      expect.arrayContaining([
        { attribute: "price", valueText: "1,299元", valueNumber: 1299, currency: "CNY", valueDate: null },
        { attribute: "discount", valueText: "8折", valueNumber: 20, currency: null, valueDate: null },
        { attribute: "promo_end_date", valueText: "2027年3月31日", valueNumber: null, currency: null, valueDate: "2027-03-31" },
      ]),
    );
  });

  it("in Hindi", () => {
    expect(read("प्रो प्लान: ₹1,29,999। वसंत ऑफ़र: 20% की छूट, 31 मार्च 2027 तक। स्टार्टर: रु 499।")).toEqual(
      expect.arrayContaining([
        { attribute: "price", valueText: "₹1,29,999", valueNumber: 129999, currency: "INR", valueDate: null },
        { attribute: "price", valueText: "रु 499", valueNumber: 499, currency: "INR", valueDate: null },
        { attribute: "discount", valueText: "20%", valueNumber: 20, currency: null, valueDate: null },
        { attribute: "promo_end_date", valueText: "31 मार्च 2027", valueNumber: null, currency: null, valueDate: "2027-03-31" },
      ]),
    );
  });

  it("reads 割 as a discount only with 引 or オフ", () => {
    expect(read("お客様の8割が満足。")).toEqual([]);
    expect(read("全品2割引。")).toEqual(expect.arrayContaining([expect.objectContaining({ attribute: "discount", valueNumber: 20 })]));
  });

  it("reads a Spanish decimal comma before a percent", () => {
    expect(read("Primavera: 12,5 % de descuento en todo.")).toEqual([
      expect.objectContaining({ attribute: "discount", valueText: "12,5 %", valueNumber: 12.5 }),
    ]);
  });

  it("reads a Spanish decimal comma or thousands dot before a currency code, and only Spanish text's dot", () => {
    expect(read("El plan Pro cuesta 39.000 KRW al mes, con soporte para todo el equipo.")).toEqual([
      expect.objectContaining({ attribute: "price", valueText: "39.000 KRW", valueNumber: 39000, currency: "KRW" }),
    ]);
    expect(read("El plan Pro cuesta 39.000 KRW al mes.")).toEqual([
      expect.objectContaining({ attribute: "price", valueText: "39.000 KRW", valueNumber: 39000, currency: "KRW" }),
    ]);
    expect(read("Plan Básico: 39,99 USD al mes.")).toEqual([
      expect.objectContaining({ attribute: "price", valueText: "39,99 USD", valueNumber: 39.99, currency: "USD" }),
    ]);
    // In English 1.500 USD is a dollar and a half, and 39,000 KRW is thirty-nine thousand.
    expect(read("The Pro plan costs 1.500 USD a month.")).toEqual([expect.objectContaining({ valueText: "1.500 USD", valueNumber: 1.5 })]);
    expect(read("The Pro plan costs 39,000 KRW a month.")).toEqual([expect.objectContaining({ valueText: "39,000 KRW", valueNumber: 39000 })]);
  });

  it("tells a start date from an end date by the word right after it", () => {
    const roles = (text: string) => read(text).map((f) => `${f.attribute}:${f.valueDate}`);
    expect(roles("2027年4月1日から2027年4月30日まで。")).toEqual(["promo_start_date:2027-04-01", "promo_end_date:2027-04-30"]);
    expect(roles("2027년 3월 1일부터 2027년 3월 31일까지")).toEqual(["promo_start_date:2027-03-01", "promo_end_date:2027-03-31"]);
    expect(roles("1 मार्च 2027 से 31 मार्च 2027 तक")).toEqual(["promo_start_date:2027-03-01", "promo_end_date:2027-03-31"]);
    expect(roles("From March 1, 2027 until March 31, 2027")).toEqual(["promo_start_date:2027-03-01", "promo_end_date:2027-03-31"]);
  });

  it("finds facts the rule-based second reading agrees with", () => {
    for (const text of [
      "Primavera: 20 % de descuento hasta el 31 de octubre de 2027.",
      "El plan Pro cuesta 39.000 KRW al mes, con soporte para todo el equipo.",
      "Plan Básico: 39,99 USD al mes.",
      "春のセール：2割引。",
      "春季特惠：8折。",
      "वसंत ऑफ़र: 20% की छूट।",
    ]) {
      for (const found of mockExtractFacts([{ ordinal: 0, content: text }])) {
        const fact = { id: "x", subject: found.subject, attribute: found.attribute, valueText: found.valueText, valueNumber: found.valueNumber, currency: found.currency, valueDate: found.valueDate };
        expect([text, found.valueText, ruleBasedReading(fact, text).verdict]).toEqual([text, found.valueText, "agreed"]);
      }
    }
  });
});
