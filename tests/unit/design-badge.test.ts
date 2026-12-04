import { describe, expect, it } from "vitest";
import { pickBadge } from "@/lib/design/badge";

const facts = new Map([
  ["discount", { attribute: "discount", status: "confirmed" }],
  ["price", { attribute: "price", status: "extracted" }],
  ["rejected", { attribute: "discount", status: "rejected" }],
  ["terms", { attribute: "terms", status: "confirmed" }],
]);

describe("the offer badge", () => {
  it("uses the words of a discount claim, before a price claim", () => {
    const claims = [
      { text: "$39", factId: "price" },
      { text: "20% off", factId: "discount" },
    ];
    expect(pickBadge(claims, facts, "Plans from $39. Now 20% off.")).toBe("20% off");
    expect(pickBadge(claims.slice(0, 1), facts, "Plans from $39.")).toBe("$39");
  });

  it("only uses words the post's copy actually says, which the claim check has read", () => {
    // The model's claim says 50%, the copy says 20%: no badge.
    expect(pickBadge([{ text: "50% off everything", factId: "discount" }], facts, "Save 20% this week")).toBeNull();
    expect(pickBadge([{ text: "20% OFF", factId: "discount" }], facts, "Save 20% off this week")).toBe("20% OFF");
    // Placeholders in the copy are not words the badge can borrow.
    expect(pickBadge([{ text: "{{confirm:terms}}", factId: "discount" }], facts, "{{confirm:terms}}")).toBeNull();
  });

  it("only uses a claim that carries a figure: a number, a currency sign or a percent sign", () => {
    // A discount claim that names the plan, not the offer, is no badge.
    expect(pickBadge([{ text: "Pro plan", factId: "discount" }], facts, "Pro plan now 20% off")).toBeNull();
    // It is skipped, not the end of the search: a later discount claim, then a price claim, still count.
    const claims = [
      { text: "Pro plan", factId: "discount" },
      { text: "$39", factId: "price" },
    ];
    expect(pickBadge(claims, facts, "Pro plan from $39")).toBe("$39");
    expect(pickBadge([...claims, { text: "20% off", factId: "discount" }], facts, "Pro plan from $39, now 20% off")).toBe("20% off");
    // Figures in other scripts and signs count too.
    expect(pickBadge([{ text: "3만원 할인", factId: "discount" }], facts, "지금 3만원 할인")).toBe("3만원 할인");
    expect(pickBadge([{ text: "₩29,000", factId: "price" }], facts, "단 ₩29,000")).toBe("₩29,000");
    expect(pickBadge([{ text: "５０％オフ", factId: "discount" }], facts, "今だけ５０％オフ")).toBe("５０％オフ");
  });

  it("skips facts a person rejected, other kinds of fact and long claims", () => {
    expect(pickBadge([{ text: "30% off", factId: "rejected" }], facts, "30% off")).toBeNull();
    expect(pickBadge([{ text: "New customers", factId: "terms" }], facts, "New customers")).toBeNull();
    const long = "20% off every single plan this spring";
    expect(pickBadge([{ text: long, factId: "discount" }], facts, long)).toBeNull();
    expect(pickBadge([{ text: "20% off", factId: "missing" }], facts, "20% off")).toBeNull();
  });
});
