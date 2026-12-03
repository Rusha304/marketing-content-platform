import { describe, expect, it } from "vitest";
import { classifyText } from "@/lib/analytics/classify";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { LABELLED } from "@/tests/fixtures/content-types/labelled";

describe("the content classifier", () => {
  it("agrees with at least 85% of the hand-labelled multilingual set", () => {
    const wrong = LABELLED.filter((item) => classifyText(item.text, item.language).type !== item.type).map((item) => ({
      expected: item.type,
      got: classifyText(item.text, item.language).type,
      text: item.text,
    }));
    const agreement = 1 - wrong.length / LABELLED.length;
    expect(LABELLED.length).toBeGreaterThanOrEqual(90);
    expect(agreement, JSON.stringify(wrong, null, 2)).toBeGreaterThanOrEqual(0.85);
  });

  it("covers every type and language in the set", () => {
    expect(new Set(LABELLED.map((item) => item.type))).toEqual(new Set(CONTENT_TYPES));
    expect(new Set(LABELLED.map((item) => item.language))).toEqual(new Set(["en", "ko", "es", "ja", "zh-Hans", "hi"]));
  });

  it("reads a question as interactive", () => {
    expect(classifyText("Coffee or tea first thing in the morning?").type).toBe("interactive");
    expect(classifyText("아침형 인간이세요, 저녁형 인간이세요?", "ko").type).toBe("interactive");
  });

  it("reads numbered tips as informative", () => {
    expect(classifyText("1. Stretch first\n2. Breathe slowly\n3. Hold for ten seconds").type).toBe("informative");
  });

  it("reads prices and percentages as promotional", () => {
    expect(classifyText("All mugs $12 this week").type).toBe("promotional");
    expect(classifyText("전 품목 30% 할인", "ko").type).toBe("promotional");
    expect(classifyText("全场8折", "zh-Hans").type).toBe("promotional");
  });

  it("reads a quoted testimonial as social proof", () => {
    expect(classifyText("“The friendliest studio in town, I've been coming for two years.” — Jae").type).toBe("social_proof");
  });

  it("is deterministic and bounded", () => {
    const text = "Big news: our new studio is now open. Which class will you try first?";
    const first = classifyText(text, "en");
    expect(classifyText(text, "en")).toEqual(first);
    expect(first.confidence).toBeGreaterThan(0);
    expect(first.confidence).toBeLessThanOrEqual(0.95);
  });

  it("falls back to informative with low confidence when nothing matches", () => {
    expect(classifyText("Studio")).toMatchObject({ type: "informative", confidence: 0.15 });
  });

  it("ignores placeholder tokens and links", () => {
    expect(classifyText("Book at {{confirm:link}} https://example.test/50-percent?x=1", "en").scores.promotional).toBeLessThan(3);
  });
});

describe("normalised text", () => {
  it("still matches Korean laughter and circled numbers", () => {
    expect(classifyText("다이어트는 내일부터 ㅋㅋㅋ", "ko").type).toBe("entertaining");
    expect(classifyText("① 반죽은 차갑게\n② 버터는 작게", "ko")).toMatchObject({ type: "informative", scores: { informative: 3 } });
  });
});
