import { describe, expect, it } from "vitest";
import { sanitizeAdaptation } from "@/lib/ai/campaign";
import type { Adaptation } from "@/lib/ai/schemas";

// The stored notes must fit the table's 4096-byte check, measured on the
// jsonb text, which spells the array out a few bytes a note longer than
// JSON.stringify. The sanitizer keeps them within a budget below that.
const BUDGET = 3800;
const bytes = (notes: Adaptation["notes"]) => Buffer.byteLength(JSON.stringify(notes), "utf8") + 4 * notes.length;

describe("sanitizeAdaptation", () => {
  it("drops notes from the end until long non-Latin notes fit the table's byte limit", () => {
    // About 290 characters each, three bytes a character, with nothing the claim finder reads.
    const ja = "丁寧な表現に変えました".repeat(26).slice(0, 290);
    const ko = "격식 있는 표현으로 바꾸었습니다 ".repeat(17).trim().slice(0, 290);
    const aspects = ["tone", "formality", "cta", "imagery", "humor", "length"] as const;
    for (const text of [ja, ko]) {
      const notes = aspects.map((aspect) => ({ aspect, note: text }));
      expect(bytes(notes)).toBeGreaterThan(4096);
      const sanitized = sanitizeAdaptation({ formality: "polite", notes });
      expect(sanitized?.formality).toBe("polite");
      const kept = sanitized?.notes ?? [];
      expect(kept.length).toBeGreaterThan(0);
      expect(kept.length).toBeLessThan(6);
      expect(bytes(kept)).toBeLessThanOrEqual(BUDGET);
      // The first notes are the ones kept, in order.
      expect(kept).toEqual(notes.slice(0, kept.length));
    }
  });

  it("leaves short English notes as they are", () => {
    const notes: Adaptation["notes"] = [
      { aspect: "tone", note: "Warmer greeting for a local audience." },
      { aspect: "formality", note: "Polite register throughout." },
      { aspect: "cta", note: "A softer call to action." },
      { aspect: "hashtags", note: "Hashtags people search for in this market." },
      { aspect: "length", note: "Shorter sentences." },
      { aspect: "imagery", note: "Seasonal imagery." },
    ];
    expect(sanitizeAdaptation({ formality: "neutral", notes })).toEqual({ formality: "neutral", notes });
  });
});
