import { describe, expect, it } from "vitest";
import type { FactValue } from "@/lib/campaigns/model";
import {
  checkStatus,
  compareSecondReading,
  findConflicts,
  ground,
  locate,
  needsPerson,
  ruleBasedReading,
  sameFactValue,
  statesMoneyOrDate,
  subjectSimilarity,
  type CheckedFact,
  type SecondFact,
} from "@/lib/facts/crosscheck";

const BROCHURE =
  "Pro plan: KRW 49,000 per month, shown as $39 abroad.\nSpring sale: 20% off until March 31, 2027.\nCall +82 2 1234 5678 to book a consultation.";

let next = 0;
function fact(partial: Partial<FactValue> & Pick<FactValue, "attribute" | "valueText">): FactValue {
  return { id: `f${next++}`, subject: "Spring sale", valueNumber: null, currency: null, valueDate: null, ...partial };
}
const from = (sourceId: string, partial: Partial<FactValue> & Pick<FactValue, "attribute" | "valueText">): CheckedFact => ({
  ...fact(partial),
  sourceId,
});

describe("grounding", () => {
  it("finds a value written as is, and says where", () => {
    const found = ground(fact({ attribute: "price", valueText: "$39" }), BROCHURE);
    expect(found.ok).toBe(true);
    expect(BROCHURE.slice(found.start, found.end)).toBe("$39");
  });

  it("reads the text as it looks: case, full-width digits and hidden characters", () => {
    expect(ground(fact({ attribute: "discount", valueText: "20% OFF" }), "Spring sale: ２０％ off").ok).toBe(true);
    expect(ground(fact({ attribute: "price", valueText: "₩6,500" }), "Sourdough ₩6,​500").ok).toBe(true);
    expect(locate("hello@example.test", "Questions: Hello@Example.test")).toEqual({ start: 11, end: 29 });
  });

  it("accepts the same value written another way, but only that value", () => {
    expect(ground(fact({ attribute: "discount", valueText: "20 percent off" }), BROCHURE).ok).toBe(true);
    expect(ground(fact({ attribute: "promo_end_date", valueText: "2027-03-31", valueDate: "2027-03-31" }), BROCHURE).ok).toBe(true);
    expect(ground(fact({ attribute: "discount", valueText: "25% off" }), BROCHURE).ok).toBe(false);
    expect(ground(fact({ attribute: "price", valueText: "$49" }), BROCHURE).ok).toBe(false);
  });

  it("refuses wording that is not there", () => {
    expect(ground(fact({ attribute: "feature", valueText: "Free parking" }), BROCHURE).ok).toBe(false);
  });
});

describe("subjects", () => {
  it("match when they read alike, in any script", () => {
    expect(subjectSimilarity("Spring sale", "spring  sale:")).toBe(1);
    expect(subjectSimilarity("Pro plan", "Pro plan monthly price")).toBeGreaterThanOrEqual(0.8);
    expect(subjectSimilarity("봄 세일", "봄 세일 행사")).toBeGreaterThanOrEqual(0.8);
    expect(subjectSimilarity("春のセール", "春のセール")).toBe(1);
  });

  it("do not match when they name different things", () => {
    expect(subjectSimilarity("Pro plan", "Starter plan")).toBeLessThan(0.8);
    expect(subjectSimilarity("Offer", "Spring offer")).toBeLessThan(0.8);
    expect(subjectSimilarity("", "Spring sale")).toBe(0);
  });
});

describe("values", () => {
  it("are compared as read, not as written", () => {
    expect(sameFactValue(fact({ attribute: "discount", valueText: "20% off" }), fact({ attribute: "discount", valueText: "20 percent" }))).toBe(true);
    expect(
      sameFactValue(
        fact({ attribute: "promo_end_date", valueText: "March 31, 2027", valueDate: "2027-03-31" }),
        fact({ attribute: "promo_end_date", valueText: "2027년 3월 31일" }),
      ),
    ).toBe(true);
    expect(sameFactValue(fact({ attribute: "price", valueText: "₩6,500" }), fact({ attribute: "price", valueText: "6,500원" }))).toBe(true);
  });

  it("differ when the number, currency or date does", () => {
    expect(sameFactValue(fact({ attribute: "discount", valueText: "20% off" }), fact({ attribute: "discount", valueText: "25% off" }))).toBe(false);
    expect(
      sameFactValue(
        fact({ attribute: "price", valueText: "KRW 49,000", valueNumber: 49000, currency: "KRW" }),
        fact({ attribute: "price", valueText: "$39", valueNumber: 39, currency: "USD" }),
      ),
    ).toBe(false);
    expect(sameFactValue(fact({ attribute: "price", valueText: "$39" }), fact({ attribute: "price", valueText: "€39" }))).toBe(false);
  });

  it("compare plain wording loosely, and never plain wording with a number", () => {
    expect(sameFactValue(fact({ attribute: "feature", valueText: "Hand-made in Seoul" }), fact({ attribute: "feature", valueText: "Handmade in Seoul" }))).toBe(true);
    expect(sameFactValue(fact({ attribute: "feature", valueText: "Hand-made in Seoul" }), fact({ attribute: "feature", valueText: "Baked in Busan" }))).toBe(false);
    expect(sameFactValue(fact({ attribute: "terms", valueText: "Pre-orders only" }), fact({ attribute: "terms", valueText: "Orders over $50" }))).toBe(false);
  });
});

describe("the rule-based second reading", () => {
  it("agrees when the sentence states that one value", () => {
    expect(ruleBasedReading(fact({ attribute: "discount", valueText: "20%" }), BROCHURE)).toMatchObject({
      by: "rules",
      verdict: "agreed",
      evidence: "Spring sale: 20% off until March 31, 2027.",
    });
    expect(ruleBasedReading(fact({ attribute: "contact", valueText: "+82 2 1234 5678" }), BROCHURE).verdict).toBe("agreed");
  });

  it("disagrees when the sentence gives the same thing two prices", () => {
    expect(ruleBasedReading(fact({ attribute: "price", subject: "Pro plan", valueText: "$39", valueNumber: 39, currency: "USD" }), BROCHURE)).toMatchObject({
      verdict: "disagreed",
      value: "KRW 49,000",
    });
  });

  it("reads an end date as the last date and a start date as the first", () => {
    const range = "Spring week runs from March 1 to March 31, 2027.";
    expect(ruleBasedReading(fact({ attribute: "promo_end_date", valueText: "March 31, 2027", valueDate: "2027-03-31" }), range).verdict).toBe("agreed");
    expect(ruleBasedReading(fact({ attribute: "promo_start_date", valueText: "March 1", valueDate: "2027-03-01" }), range).verdict).toBe("agreed");
    expect(ruleBasedReading(fact({ attribute: "promo_end_date", valueText: "March 1", valueDate: "2027-03-01" }), range)).toMatchObject({
      verdict: "disagreed",
      value: "March 31, 2027",
    });
  });

  it("cannot vouch for a value that is not there, or for plain wording", () => {
    expect(ruleBasedReading(fact({ attribute: "discount", valueText: "25%" }), BROCHURE).verdict).toBe("missing");
    expect(ruleBasedReading(fact({ attribute: "feature", valueText: "Free parking" }), BROCHURE).verdict).toBe("skipped");
    expect(ruleBasedReading(fact({ attribute: "price", valueText: "Free" }), BROCHURE).verdict).toBe("skipped");
  });

  it("reads Korean sentences too", () => {
    const text = "봄 신상품 출시. 가격은 39,000원입니다.";
    expect(ruleBasedReading(fact({ attribute: "price", valueText: "39,000원", valueNumber: 39000, currency: "KRW" }), text).verdict).toBe("agreed");
  });
});

describe("a model's second reading", () => {
  const second = (partial: Partial<SecondFact>): SecondFact => ({
    subject: "Spring sale",
    attribute: "discount",
    valueText: "20%",
    valueNumber: 20,
    currency: null,
    valueDate: null,
    evidence: "Spring sale: 20% off until March 31, 2027.",
    ...partial,
  });
  const mine = fact({ attribute: "discount", valueText: "20% off", valueNumber: 20 });

  it("agrees on the same subject, attribute and value, quoted from the text", () => {
    expect(compareSecondReading(mine, [second({})], BROCHURE)).toMatchObject({ by: "model", verdict: "agreed" });
  });

  it("disagrees when it read another value for the same thing", () => {
    const other = second({ valueText: "25%", valueNumber: 25, evidence: "Spring sale: 20% off" });
    // 25% is not in the text, so that reading does not count at all.
    expect(compareSecondReading(mine, [other], BROCHURE).verdict).toBe("missing");
    const price = fact({ attribute: "price", subject: "Pro plan", valueText: "$39", valueNumber: 39, currency: "USD" });
    const read = second({ attribute: "price", subject: "Pro plan", valueText: "KRW 49,000", valueNumber: 49000, currency: "KRW", evidence: "Pro plan: KRW 49,000 per month" });
    expect(compareSecondReading(price, [read], BROCHURE)).toMatchObject({ verdict: "disagreed", value: "KRW 49,000" });
  });

  it("ignores evidence that is not in the text, and other subjects", () => {
    expect(compareSecondReading(mine, [second({ evidence: "Spring sale: twenty percent off, always." })], BROCHURE).verdict).toBe("missing");
    expect(compareSecondReading(mine, [second({ subject: "Autumn sale" })], BROCHURE).verdict).toBe("missing");
    expect(compareSecondReading(mine, [], BROCHURE).verdict).toBe("missing");
  });
});

describe("conflicts between sources", () => {
  it("are the same subject and attribute with different values in different sources", () => {
    const brochure = from("brochure", { attribute: "discount", valueText: "20% off" });
    const flyer = from("flyer", { attribute: "discount", subject: "Spring sale:", valueText: "25% off" });
    const groups = findConflicts([brochure, flyer, from("flyer", { attribute: "price", valueText: "$5" })]);
    expect(groups).toEqual([{ attribute: "discount", subject: "Spring sale", factIds: [brochure.id, flyer.id].sort() }]);
  });

  it("are not two facts that agree, two from one source, other subjects, or plain wording", () => {
    expect(findConflicts([from("a", { attribute: "discount", valueText: "20%" }), from("b", { attribute: "discount", valueText: "20 percent" })])).toEqual([]);
    expect(findConflicts([from("a", { attribute: "discount", valueText: "20%" }), from("a", { attribute: "discount", valueText: "25%" })])).toEqual([]);
    expect(
      findConflicts([
        from("a", { attribute: "price", subject: "Pro plan", valueText: "$39" }),
        from("b", { attribute: "price", subject: "Starter plan", valueText: "$19" }),
      ]),
    ).toEqual([]);
    expect(
      findConflicts([
        from("a", { attribute: "feature", valueText: "Hand-made" }),
        from("b", { attribute: "feature", valueText: "Baked fresh" }),
      ]),
    ).toEqual([]);
  });

  it("leave out details a person supplied to a campaign", () => {
    expect(findConflicts([from("a", { attribute: "discount", valueText: "20%" }), { ...fact({ attribute: "discount", valueText: "25%" }), sourceId: null }])).toEqual([]);
  });
});

describe("the status shown", () => {
  it("follows a fixed order: conflict, ungrounded, then the second reading", () => {
    const agreed = { grounding: { ok: true }, second: { by: "rules" as const, verdict: "agreed" as const } };
    expect(checkStatus(agreed, true)).toBe("conflict");
    expect(checkStatus(agreed, false)).toBe("agreed");
    expect(checkStatus({ ...agreed, grounding: { ok: false } }, false)).toBe("ungrounded");
    expect(checkStatus({ ...agreed, second: { by: "model", verdict: "missing" } }, false)).toBe("disagreed");
    expect(checkStatus({ ...agreed, second: { by: "rules", verdict: "skipped" } }, false)).toBe("unchecked");
    expect(checkStatus({}, false)).toBe("unchecked");
  });

  it("needs a person for every price, discount and date, and anything not agreed", () => {
    expect(needsPerson(fact({ attribute: "price", valueText: "$5" }), "agreed")).toBe(true);
    expect(needsPerson(fact({ attribute: "other", valueText: "May 1", valueDate: "2027-05-01" }), "agreed")).toBe(true);
    expect(needsPerson(fact({ attribute: "contact", valueText: "hi@example.test" }), "agreed")).toBe(false);
    expect(needsPerson(fact({ attribute: "contact", valueText: "hi@example.test" }), "unchecked")).toBe(true);
  });
});

describe("after review", () => {
  it("does not let equal numbers hide a negation, another unit or other wording", () => {
    const terms = (valueText: string) => fact({ attribute: "terms", valueText });
    expect(sameFactValue(terms("Refundable within 30 days"), terms("Not refundable within 30 days"))).toBe(false);
    expect(sameFactValue(terms("Free delivery within 30 days"), terms("Free delivery within 30 minutes"))).toBe(false);
    expect(sameFactValue(fact({ attribute: "feature", valueText: "Waterproof" }), fact({ attribute: "feature", valueText: "Not waterproof" }))).toBe(false);
    expect(sameFactValue(fact({ attribute: "feature", valueText: "送料無料" }), fact({ attribute: "feature", valueText: "送料" }))).toBe(false);
    expect(sameFactValue(terms("Refundable within 30 days"), terms("Refundable within 30 days."))).toBe(true);
  });

  it("lets only the most alike subject's reading decide", () => {
    const price = fact({ attribute: "price", subject: "Pro plan", valueText: "$39", valueNumber: 39, currency: "USD" });
    const text = "Pro plan: $49. Pro plan for teams: $39.";
    const read = (subject: string, valueText: string, evidence: string): SecondFact => ({
      subject,
      attribute: "price",
      valueText,
      valueNumber: Number(valueText.slice(1)),
      currency: "USD",
      valueDate: null,
      evidence,
    });
    expect(
      compareSecondReading(price, [read("Pro plan for teams", "$39", "Pro plan for teams: $39."), read("Pro plan", "$49", "Pro plan: $49.")], text),
    ).toMatchObject({ verdict: "disagreed", value: "$49" });
  });

  it("disagrees when a sentence gives two contacts of one kind", () => {
    expect(ruleBasedReading(fact({ attribute: "contact", valueText: "02-111-1111" }), "Call 02-111-1111 or 02-222-2222.").verdict).toBe("disagreed");
    expect(ruleBasedReading(fact({ attribute: "contact", valueText: "02-111-1111" }), "Call 02-111-1111 or see example.test.").verdict).toBe("agreed");
  });

  it("holds the filed currency and year to the words", () => {
    const euros = fact({ attribute: "price", subject: "Pro plan", valueText: "$39", valueNumber: 39, currency: "EUR" });
    expect(ruleBasedReading(euros, "Pro plan: $39.").verdict).toBe("disagreed");
    expect(sameFactValue(euros, fact({ attribute: "price", valueText: "$39", valueNumber: 39, currency: "USD" }))).toBe(false);
    const thisYear = fact({ attribute: "promo_end_date", valueText: "March 31", valueDate: "2027-03-31" });
    const nextYear = fact({ attribute: "promo_end_date", valueText: "March 31", valueDate: "2028-03-31" });
    expect(sameFactValue(thisYear, nextYear)).toBe(false);
  });

  it("gives a date without a year the year it is meant in", () => {
    const text = "The offer runs from December 20 to January 5, 2027.";
    expect(ruleBasedReading(fact({ attribute: "promo_end_date", valueText: "January 5, 2027", valueDate: "2027-01-05" }), text).verdict).toBe("agreed");
    expect(ruleBasedReading(fact({ attribute: "promo_start_date", valueText: "December 20", valueDate: "2026-12-20" }), text).verdict).toBe("agreed");
    expect(ruleBasedReading(fact({ attribute: "promo_end_date", valueText: "December 20", valueDate: "2026-12-20" }), text).verdict).toBe("disagreed");
    const noYears = "Open from December 20 to January 5.";
    expect(ruleBasedReading(fact({ attribute: "promo_end_date", valueText: "January 5", valueDate: "2027-01-05" }), noYears).verdict).toBe("agreed");
  });

  it("knows which values state money or a date, whatever their attribute", () => {
    expect(statesMoneyOrDate(fact({ attribute: "other", valueText: "20% off" }))).toBe(true);
    expect(statesMoneyOrDate(fact({ attribute: "terms", valueText: "Until March 31", valueDate: "2027-03-31" }))).toBe(true);
    expect(statesMoneyOrDate(fact({ attribute: "hours", valueText: "10:00 to 19:00" }))).toBe(false);
    expect(statesMoneyOrDate(fact({ attribute: "contact", valueText: "+82 2 1234 5678" }))).toBe(false);
  });
});
