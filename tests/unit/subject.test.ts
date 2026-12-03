import { describe, expect, it } from "vitest";
import { subjectOf } from "@/lib/analytics/subject";

describe("what a recommendation is about", () => {
  it("names each dimension in both interface languages", () => {
    expect(subjectOf({ value: { content_type: "entertaining", language: "ko" } })).toEqual({ en: "Entertaining, Korean", ko: "재미형, 한국어" });
    expect(subjectOf({ value: { provider: "instagram", daypart: "evening" } })).toEqual({ en: "Instagram, Evening", ko: "Instagram, 저녁" });
    expect(subjectOf({ value: { weekday: "5" } }).en).toBe("Friday");
  });

  it("keeps an unknown value as it is rather than failing", () => {
    expect(subjectOf({ value: { content_type: "mystery" } }).en).toBe("mystery");
  });
});

describe("subject order", () => {
  it("names the type before the language whatever order the keys come in", () => {
    expect(subjectOf({ value: { language: "ko", content_type: "entertaining" } }).en).toBe("Entertaining, Korean");
  });
});
