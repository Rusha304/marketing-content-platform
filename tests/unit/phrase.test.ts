import { describe, expect, it } from "vitest";
import { numbersMatch } from "@/lib/analytics/phrase";
import type { Evidence } from "@/lib/analytics/recommend";

const evidence: Evidence = {
  metric: "views",
  n: 11,
  maturing: 1,
  median: 2.34,
  low: 1.0,
  high: 3.1,
  shrunk: 2.0,
  p: 0.001,
  confidence: "strong",
  itemIds: [],
  slots: [{ weekday: 5, hour: 19 }],
  from: "",
  to: "",
};

describe("numbersMatch", () => {
  it("keeps the evidence's own numbers in the forms people write them", () => {
    expect(numbersMatch("Across 11 posts these drew 2.3x the usual views.", evidence)).toBe(true);
    expect(numbersMatch("They drew 2.34 times the usual, between 1.0x and 3.1x.", evidence)).toBe(true);
    expect(numbersMatch("134% more views than usual, with 1 still maturing.", evidence)).toBe(true);
    expect(numbersMatch("게시물 11개에서 평소의 2.3배 조회수를 기록했습니다.", evidence)).toBe(true);
  });

  it("refuses numbers the model was not given, such as hours and the 14-day window", () => {
    expect(numbersMatch("Posts at 7 pm did best.", evidence)).toBe(false);
    expect(numbersMatch("Posts 14 days old or more.", evidence)).toBe(false);
  });

  it("refuses a count, an hour or the 14-day window used as a multiplier", () => {
    expect(numbersMatch("These drew 14x the usual views.", evidence)).toBe(false);
    expect(numbersMatch("These drew 11 times the usual views.", evidence)).toBe(false);
    expect(numbersMatch("평소보다 19배 많은 조회수입니다.", evidence)).toBe(false);
  });

  it("refuses numbers written as words, in English and Korean", () => {
    for (const text of [
      "Fourteen posts did well.",
      "Views rose forty percent.",
      "Fifty percent more views.",
      "A fourfold rise in views.",
      "Views came in thrice as often.",
      "A third more views.",
      "평소보다 삼 배 많은 조회수입니다.",
      "평소보다 세 배 많은 조회수입니다.",
      "다섯 건의 게시물이 좋았습니다.",
      "조회수가 절반으로 줄었습니다.",
      "백 퍼센트 늘었습니다.",
      "Posts like this doubled your views.",
      "Views nearly tripled.",
      "Views quadrupled.",
      "Views halved.",
      "게시물 열다섯 건이 좋았습니다.",
      "게시물 십오 건이 좋았습니다.",
      "영상 구 편이 좋았습니다.",
      "열두 편이 좋았습니다.",
      "스물두 건이 좋았습니다.",
      "Views rose ８０%.",
    ]) {
      expect(numbersMatch(text, evidence), text).toBe(false);
    }
  });

  it("does not mistake ordinary words for numbers", () => {
    expect(numbersMatch("이번 주에도 비슷한 게시물을 올려 보세요.", evidence)).toBe(true);
    expect(numbersMatch("이 건은 다른 형식과 비교해 보세요.", evidence)).toBe(true);
    expect(numbersMatch("일관된 형식이 도움이 됩니다.", evidence)).toBe(true);
    expect(numbersMatch("다양한 형식을 시도해 보세요.", evidence)).toBe(true);
    expect(numbersMatch("Someone may unfold this later; keep posting.", evidence)).toBe(true);
  });
});
