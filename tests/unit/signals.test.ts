import { describe, expect, it } from "vitest";
import { detectSignals, type SignalContext } from "@/lib/review/signals";

// What approval rules match on: whether a post states a price, a discount or a date.

const none: SignalContext = { cited: [], facts: [], formTexts: [], supplied: [] };

describe("detectSignals", () => {
  it.each([
    ["Only $19.99 this week", ["price"]],
    ["Save 20% on everything", ["discount"]],
    ["Ends March 31", ["date"]],
    ["Sale ends 3/31", ["date"]],
    ["단 19,900원", ["price"]],
    ["20% 할인", ["discount"]],
    ["3월 31일까지", ["date"]],
    ["Save 20% until March 31, now $19.99", ["price", "discount", "date"]],
  ])("reads %j as %j", (text, expected) => {
    expect(detectSignals(text, none)).toEqual(expected);
  });

  it("ignores numbers that are neither money, a discount nor a date", () => {
    expect(detectSignals("Open every day from 9. Now 2 for 1. Spring 2027 collection. Free shipping.", none)).toEqual([]);
  });

  it("counts the facts a post cites, so an unusual wording of a price is still covered", () => {
    expect(detectSignals("Half off the whole menu, this weekend only", { ...none, cited: ["discount", "promo_end_date"] })).toEqual(["discount", "date"]);
    expect(detectSignals("A great deal", { ...none, cited: ["price", "feature"] })).toEqual(["price"]);
  });

  it("counts a value a person supplied, in the form it was written into the post's language", () => {
    const supplied = [
      { field: "promo_end_date" as const, value: "2027年3月31日" },
      { field: "price" as const, value: "₹1,299" },
      { field: "terms" as const, value: "New customers only" },
    ];
    expect(detectSignals("春のセールは2027年3月31日まで。New customers only.", { ...none, supplied })).toEqual(["date"]);
    expect(detectSignals("अब सिर्फ़ ₹1,299 में", { ...none, supplied })).toEqual(["price"]);
    // Supplied but not shown in this post: nothing.
    expect(detectSignals("Spring is here", { ...none, supplied })).toEqual([]);
  });

  it("reads a bare number as the price or discount it repeats from a fact or the campaign form", () => {
    expect(detectSignals("Now only 19.99", { ...none, formTexts: ["Our sourdough is $19.99 this month"] })).toEqual(["price"]);
    expect(detectSignals("#50off everything", { ...none, formTexts: ["50% off all shoes"] })).toEqual(["discount"]);
    expect(
      detectSignals("Loaves at 3980 this week", { ...none, facts: [{ attribute: "price", valueText: "3,980 yen", valueNumber: 3980 }] }),
    ).toEqual(["price"]);
    // A number the form uses for something else is not a price.
    expect(detectSignals("Open from 9", { ...none, formTexts: ["We open at 9 every day"] })).toEqual([]);
  });

  it("reads a Spanish post's bare numbers the Spanish way when it repeats a price", () => {
    const es = { language: "es" };
    expect(detectSignals("Plan Pro: ¡ahora solo 19,99 al mes!", { ...none, formTexts: ["Pro plan now $19.99 a month"] }, es)).toEqual(["price"]);
    expect(detectSignals("¡Ahora solo 39.000 al mes!", { ...none, formTexts: ["Pro plan KRW 39,000 per month"] }, es)).toEqual(["price"]);
    expect(
      detectSignals("Ahora solo 39.000 por tiempo limitado.", { ...none, facts: [{ attribute: "price", valueText: "39,000원", valueNumber: 39000 }] }, es),
    ).toEqual(["price"]);
    expect(
      detectSignals("Ahora solo 39,90 en todas las tiendas.", { ...none, facts: [{ attribute: "price", valueText: "$39.90", valueNumber: 39.9 }] }, es),
    ).toEqual(["price"]);
    expect(detectSignals("Ahora solo 39 mil", { ...none, facts: [{ attribute: "price", valueText: "₩39,000", valueNumber: 39000 }] }, es)).toEqual(["price"]);
    // A number the form uses for something else is still not a price.
    expect(detectSignals("Abrimos a las 9", { ...none, formTexts: ["We open at 9 every day"] }, es)).toEqual([]);
  });

  it("keeps the English reading too, for Spanish written with English-style numbers", () => {
    // es-MX writes 1,500 the English way; the Spanish reading alone would make it 1.5.
    expect(detectSignals("Ahora solo 1,500 al mes", { ...none, formTexts: ["Now $1,500 a month"] }, { language: "es-MX" })).toEqual(["price"]);
    expect(detectSignals("Now only 19.99", { ...none, formTexts: ["Our sourdough is $19.99 this month"] }, { language: "en" })).toEqual(["price"]);
    expect(detectSignals("Open from 9", { ...none, formTexts: ["We open at 9 every day"] }, { language: "en" })).toEqual([]);
  });

  it("lists each signal once, in a fixed order", () => {
    expect(detectSignals("$5, $6 and $7. 10% then 20%.", { ...none, cited: ["price", "discount"] })).toEqual(["price", "discount"]);
  });
});
