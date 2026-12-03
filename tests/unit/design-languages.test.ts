import { describe, expect, it } from "vitest";
import { breakLines, fitText, type FitFont, type Measure } from "@/lib/design/fit";
import { fontStack, fontWeight, scriptFallback } from "@/lib/design/fonts";

// Text fitting and fonts for Japanese, Chinese and Hindi graphics.

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Han, kana and Hangul 1 em; a Devanagari cluster 0.6 em; Latin 0.55 em; a space 0.3 em; anything else 0.5 em. */
const measure: Measure = (text, font) => {
  let width = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (/^[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]$/u.test(segment)) width += 1;
    else if (/\p{Script=Devanagari}/u.test(segment)) width += 0.6;
    else if (/^[A-Za-z0-9]$/.test(segment)) width += 0.55;
    else if (segment === " ") width += 0.3;
    else width += 0.5;
  }
  return width * font.size;
};
const font: FitFont = { family: "Test", weight: 400, size: 10 };

const NEVER_FIRST = /^[。、，．！？）」』】ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶーｰ”।॥%％〜～・･]/u;

describe("Japanese lines", () => {
  const text = "春の特別キャンペーンです。ご予約はお早めにどうぞ。ちょっとしたプレゼントもご用意しています。";
  it.each([40, 50, 60, 70, 80, 90, 110])("at %i px never start with closing punctuation, a small kana or ー", (width) => {
    const lines = breakLines(text, width, font, measure);
    expect(lines.join("")).toBe(text);
    for (const line of lines.slice(1)) expect(line).not.toMatch(NEVER_FIRST);
  });
});

describe("Japanese date ranges and lists", () => {
  it.each([
    ["3月1日〜3月31日", 35],
    ["春の新メニュー登場。4月1日〜4月30日まで、ヨガ・ピラティス体験を実施中です。", 50],
    ["ヨガ・ピラティス・ストレッチ体験", 75],
  ])("%s at %i px never starts a line with 〜 or ・", (text, width) => {
    const lines = breakLines(text, width, font, measure);
    expect(lines.join("")).toBe(text);
    for (const line of lines.slice(1)) expect(line).not.toMatch(NEVER_FIRST);
  });
});

describe("Chinese lines", () => {
  const text = "春季特惠，全场商品8折优惠！欢迎到店选购，期待您的光临。";
  it.each([40, 50, 60, 70, 90])("at %i px never start with closing punctuation", (width) => {
    const lines = breakLines(text, width, font, measure);
    expect(lines.join("")).toBe(text);
    for (const line of lines.slice(1)) expect(line).not.toMatch(NEVER_FIRST);
  });
});

describe("Hindi lines", () => {
  const text = "वसंत ऑफ़र: क्षेत्रीय स्टूडियो में 20% की छूट। अभी बुक करें!";
  const clusters = ["क्षे", "स्टू", "छू"];

  it.each([30, 40, 50, 70])("at %i px wrap at spaces and keep the danda with its word", (width) => {
    const lines = breakLines(text, width, font, measure);
    expect(lines.join(" ").replace(/\s+/g, " ")).toBe(text);
    for (const line of lines.slice(1)) expect(line).not.toMatch(NEVER_FIRST);
  });

  it("never splits a conjunct, even inside a word wider than the line", () => {
    for (const width of [5, 8, 10, 12, 15]) {
      const lines = breakLines("क्षत्रियस्त्रीस्टूडियो", width, font, measure);
      for (const line of lines) expect(line).not.toMatch(/^[ा-्]|्$/u);
      expect(lines.join("")).toBe("क्षत्रियस्त्रीस्टूडियो");
    }
    const fitted = fitText(text, { width: 60, height: 40 }, { family: "Test", weight: 400, size: 10, minSize: 6, lineHeight: 1.8 }, measure);
    for (const cluster of clusters) {
      if (!text.includes(cluster)) continue;
      // A cluster that is drawn is drawn whole.
      for (const line of fitted.lines) expect(line.endsWith(cluster.slice(0, -1))).toBe(false);
    }
  });
});

describe("fonts for each script", () => {
  it("puts Japanese and Chinese faces first, so Han characters take their own forms", () => {
    expect(scriptFallback("ご予約はこちら")).toEqual({ family: "Noto Sans JP", first: true });
    expect(scriptFallback("春季特惠")).toEqual({ family: "Noto Sans SC", first: true });
    expect(scriptFallback("新登場", "ja")).toEqual({ family: "Noto Sans JP", first: true });
    expect(fontStack("black-han-sans", "春のセール")).toBe('"Noto Sans JP", "Black Han Sans", sans-serif');
    expect(fontStack("nanum-myeongjo", "春季特惠")).toBe('"Noto Sans SC", "Nanum Myeongjo", serif');
  });

  it("draws a Japanese post's kanji-only text in the Japanese face", () => {
    expect(fontStack("noto-sans-kr", "期間限定")).toBe('"Noto Sans SC", "Noto Sans KR", sans-serif');
    expect(fontStack("noto-sans-kr", "期間限定", "ja")).toBe('"Noto Sans JP", "Noto Sans KR", sans-serif');
    expect(fontStack("noto-sans-kr", "全品半額", "ja-JP")).toBe('"Noto Sans JP", "Noto Sans KR", sans-serif');
  });

  it("falls back to Noto Sans Devanagari after the kit's font", () => {
    expect(fontStack("noto-sans-kr", "वसंत ऑफ़र")).toBe('"Noto Sans KR", "Noto Sans Devanagari", sans-serif');
  });

  it("leaves English, Spanish and Korean (with Hanja) in the kit's font", () => {
    expect(fontStack("noto-sans-kr", "Spring sale")).toBe('"Noto Sans KR", sans-serif');
    expect(fontStack("noto-sans-kr", "Oferta de primavera")).toBe('"Noto Sans KR", sans-serif');
    expect(fontStack("noto-sans-kr", "봄 세일 大잔치")).toBe('"Noto Sans KR", sans-serif');
    expect(fontStack("noto-sans-kr")).toBe('"Noto Sans KR", sans-serif');
  });

  it("keeps Japanese and Chinese headlines bold when the kit's font has only one weight", () => {
    // Noto Sans JP and SC draw this text, and they ship 700.
    expect(fontWeight("black-han-sans", 700, "期間限定セール", "ja")).toBe(700);
    expect(fontWeight("gowun-dodum", 700, "春季特惠", "zh-Hans")).toBe(700);
    expect(fontWeight("black-han-sans", 400, "期間限定セール", "ja")).toBe(400);
    // The kit's font draws Korean and Devanagari, so its weights still apply.
    expect(fontWeight("black-han-sans", 700, "세일")).toBe(400);
    expect(fontWeight("gowun-dodum", 700, "वसंत ऑफ़र", "hi")).toBe(400);
  });
});
