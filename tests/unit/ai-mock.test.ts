import { describe, expect, it } from "vitest";
import { mockEmbedding, mockExtractFacts } from "@/lib/ai/mock";
import { ExtractedFact } from "@/lib/ai/schemas";

const facts = (content: string) => mockExtractFacts([{ ordinal: 3, content }]);

describe("mockExtractFacts", () => {
  it("finds prices in won and dollars, with the currency", () => {
    const found = facts("Starter plan: ₩29,000 per month. Pro plan costs 49,000원.");
    expect(found.filter((f) => f.attribute === "price").map((f) => [f.valueNumber, f.currency])).toEqual([
      [29000, "KRW"],
      [49000, "KRW"],
    ]);
  });

  it("reads an end date in English and Korean", () => {
    const english = facts("Spring sale ends December 31, 2026.");
    expect(english.find((f) => f.attribute === "promo_end_date")?.valueDate).toBe("2026-12-31");
    const korean = facts("봄맞이 할인은 2027년 3월 15일까지입니다.");
    expect(korean.find((f) => f.attribute === "promo_end_date")?.valueDate).toBe("2027-03-15");
  });

  it("finds discounts and contacts, and keeps the chunk ordinal", () => {
    const found = facts("Save 20% off. Call +82 2 1234 5678 or email hello@example.test");
    expect(found.map((f) => f.attribute).sort()).toEqual(["contact", "contact", "discount"]);
    expect(new Set(found.map((f) => f.chunkOrdinal))).toEqual(new Set([3]));
  });

  it("ignores impossible dates", () => {
    expect(facts("Valid until 2026-02-30.").some((f) => f.valueDate)).toBe(false);
  });

  it("produces output that passes the real schema", () => {
    for (const fact of facts("Pro ₩49,000 until 2026-12-31, 10% off, call 010-1234-5678")) {
      expect(ExtractedFact.safeParse(fact).success).toBe(true);
    }
  });

  it("finds nothing in text without facts", () => {
    expect(facts("We love making things people enjoy.")).toEqual([]);
  });
});

describe("mockEmbedding", () => {
  it("is deterministic, unit length and the requested size", () => {
    const a = mockEmbedding("hello", 768);
    expect(a).toHaveLength(768);
    expect(Math.hypot(...a)).toBeCloseTo(1, 6);
    expect(mockEmbedding("hello", 768)).toEqual(a);
    expect(mockEmbedding("world", 768)).not.toEqual(a);
  });
});
