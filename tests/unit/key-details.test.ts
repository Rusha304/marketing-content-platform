import { describe, expect, it } from "vitest";
import { MOST_SHOWN, needsYes, pickDetails, relevance, words, type RankedDetail } from "@/lib/campaigns/key-details";

let next = 0;
const detail = (subject: string, attribute: string, value: string, state: RankedDetail["state"] = "confirmed"): RankedDetail => ({
  id: `f${++next}`,
  subject,
  attribute,
  value,
  state,
});

const empty = { name: "", keyMessage: "", objectiveDetails: "", audience: "" };

// A pasta shop's material: one campaign's details among many others.
const start = detail("Pasta Weekends", "promo_start_date", "December 7, 2026", "agreed");
const end = detail("Pasta Weekends", "promo_end_date", "December 28, 2026", "check");
const price = detail("Pasta Weekends set", "price", "₩39,000", "check");
const feature = detail("Pasta Weekends", "feature", "Fresh pasta for two with a glass of wine");
const material = [
  price,
  detail("Steak set", "price", "₩59,000", "check"),
  detail("Wine flight", "price", "₩25,000", "check"),
  detail("Delivery", "terms", "Free delivery on orders over ₩50,000"),
  start,
  end,
  detail("Second shop", "promo_start_date", "January 15, 2027", "check"),
  feature,
  detail("Phone", "contact", "02-555-0101"),
  detail("Kids menu", "feature", "Small plates for children"),
  detail("Gift cards", "feature", "Available at the counter"),
];

describe("words", () => {
  it("drops filler words, numbers and single letters", () => {
    expect(words("The Pasta Weekends are back for 2026 & you!")).toEqual(["pasta", "weekends", "back"]);
  });
});

describe("relevance", () => {
  it("matches the same word with a different ending, in English and Korean", () => {
    expect(relevance({ subject: "Pasta weekend", value: "" }, words("Pasta Weekends")).subject).toBe(2);
    expect(relevance({ subject: "파스타 세트", value: "" }, words("파스타를 주말에 즐기세요")).subject).toBe(1);
  });

  it("counts the subject more than the value", () => {
    const query = words("Pasta Weekends");
    expect(relevance({ subject: "Pasta Weekends", value: "" }, query).score).toBeGreaterThan(
      relevance({ subject: "Set menu", value: "Pasta Weekends" }, query).score,
    );
  });

  it("does not match unrelated short pieces of words", () => {
    expect(relevance({ subject: "Steak set", value: "₩59,000" }, words("Pasta Weekends")).score).toBe(0);
  });
});

describe("pickDetails", () => {
  const brief = { ...empty, name: "Pasta Weekends", keyMessage: "Fresh pasta every weekend in December", audience: "Couples nearby" };

  it("shows the campaign's own details and puts the rest away", () => {
    const { shown, rest } = pickDetails(material, brief);
    expect(shown.map((d) => d.id)).toEqual([price, start, end, feature].map((d) => d.id));
    expect(rest).toHaveLength(material.length - 4);
    expect(rest.map((d) => d.subject)).toContain("Second shop");
  });

  it("keeps the original order so rows do not jump while typing", () => {
    const { shown } = pickDetails(material, brief);
    const order = shown.map((d) => material.indexOf(d));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("works this out again as the person types", () => {
    const steak = pickDetails(material, { ...empty, name: "Steak night" });
    expect(steak.shown.map((d) => d.subject)).toContain("Steak set");
    for (const pasta of [price, start, end]) expect(steak.shown).not.toContain(pasta);
  });

  it("keeps at most about eight, but always the matching prices and dates", () => {
    const many = Array.from({ length: 20 }, (_, i) => detail(`Pasta dish ${i}`, "feature", "Pasta"));
    const dates = [detail("Pasta days", "promo_start_date", "May 1"), detail("Pasta days", "promo_end_date", "May 9")];
    const { shown } = pickDetails([...many, ...dates], { ...empty, name: "Pasta days" });
    expect(shown.length).toBeLessThanOrEqual(MOST_SHOWN);
    expect(shown).toEqual(expect.arrayContaining(dates));
  });

  it("fills a few rows from the AI's pick when little matches", () => {
    const keyFacts = [feature.id, start.id];
    const { shown } = pickDetails(material, { ...empty, name: "Winter" }, keyFacts);
    expect(shown.map((d) => d.id)).toEqual(expect.arrayContaining(keyFacts));
    expect(shown).toHaveLength(3);
  });

  it("does not fill rows with other products' prices that would ask for a yes", () => {
    const { shown } = pickDetails(material, { ...empty, name: "Winter" });
    expect(shown).toHaveLength(3);
    expect(shown.some((d) => needsYes(d, [], []))).toBe(false);
  });

  it("shows a few rows before anything is typed", () => {
    expect(pickDetails(material, empty).shown).toHaveLength(5);
    expect(pickDetails([], empty)).toEqual({ shown: [], rest: [] });
  });

  it("keeps rows the person worked on", () => {
    const phone = material.find((d) => d.subject === "Phone")!;
    expect(pickDetails(material, brief, [], [phone.id]).shown).toContain(phone);
  });
});

describe("needsYes", () => {
  it("asks only about switched-on prices, discounts and dates that wait for a person", () => {
    expect(needsYes(start, [], [])).toBe(true);
    expect(needsYes(end, [], [])).toBe(true);
    expect(needsYes(start, [start.id], [])).toBe(false);
    expect(needsYes(start, [], ["promo_start_date"])).toBe(false);
    expect(needsYes({ ...start, state: "confirmed" }, [], [])).toBe(false);
    expect(needsYes({ ...start, state: "usable" }, [], [])).toBe(false);
    expect(needsYes(detail("Phone", "contact", "02-555-0101", "check"), [], [])).toBe(false);
  });
});
