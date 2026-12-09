import { describe, expect, it } from "vitest";
import { breakLines, fitText, measureLine, WHOLE_FLOOR, type FitFont, type FitStyle, type Measure } from "@/lib/design/fit";
import { nodeSpecs, prepareScene } from "@/lib/design/render";
import type { Scene, TextLayer } from "@/lib/design/scene";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Latin letters and digits 0.55 em, Hangul and CJK 1 em, a space 0.3 em, anything else 0.5 em. */
const measure: Measure = (text, font) => {
  let width = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (/^[A-Za-z0-9]$/.test(segment)) width += 0.55;
    else if (/^[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(segment)) width += 1;
    else if (segment === " ") width += 0.3;
    else width += 0.5;
  }
  return width * font.size;
};

const font = (size = 10): FitFont => ({ family: "Test", weight: 400, size });
const style = (overrides: Partial<FitStyle> = {}): FitStyle => ({
  family: "Test",
  weight: 400,
  size: 40,
  minSize: 20,
  lineHeight: 1.2,
  ...overrides,
});
const withoutSpace = (text: string) => text.replace(/\s+/g, "");
const CLOSING = "。、，．！？）」』,.!?";

describe("breaking lines", () => {
  it("wraps English at spaces", () => {
    // Each letter is 5.5 px and a space 3 px at 10 px.
    expect(breakLines("The quick brown fox jumps", 50, font(), measure)).toEqual(["The quick", "brown fox", "jumps"]);
  });

  it("wraps Korean only at spaces and never splits a word that fits", () => {
    const text = "오늘의 특별한 할인 이벤트";
    expect(breakLines(text, 65, font(), measure)).toEqual(["오늘의 특별한", "할인 이벤트"]);
    // "오늘의 특" would fit in 45 px if Korean broke between syllables.
    expect(breakLines(text, 45, font(), measure)).toEqual(["오늘의", "특별한", "할인", "이벤트"]);
  });

  it("breaks a word wider than the line between graphemes", () => {
    expect(breakLines("Extraordinarily", 30, font(), measure)).toEqual(["Extra", "ordin", "arily"]);
  });

  it("keeps an emoji with a skin tone whole when breaking a word", () => {
    const thumbs = "👍🏽".repeat(6);
    const lines = breakLines(thumbs, 12, font(), measure);
    expect(lines).toEqual(["👍🏽👍🏽", "👍🏽👍🏽", "👍🏽👍🏽"]);
  });

  it("breaks Japanese without spaces between characters", () => {
    expect(breakLines("今日はとても良い天気です", 45, font(), measure)).toEqual(["今日はと", "ても良い", "天気です"]);
  });

  it("does not start a line with closing punctuation", () => {
    // At 70 px, "今日は晴れです" fills the first line exactly; "。" is pulled
    // back by moving "す" down with it.
    const lines = breakLines("今日は晴れです。明日も晴れ。", 70, font(), measure);
    expect(lines).toEqual(["今日は晴れで", "す。明日も晴れ。"]);
    expect(lines.some((line) => CLOSING.includes(line.charAt(0)))).toBe(false);
    const chinese = breakLines("我们的新产品，今天正式上市！", 60, font(), measure);
    expect(chinese.some((line) => CLOSING.includes(line.charAt(0)))).toBe(false);
    expect(chinese.join("")).toBe("我们的新产品，今天正式上市！");
  });

  it("keeps explicit newlines and collapses spaces", () => {
    expect(breakLines("Line  one\nLine two", 500, font(), measure)).toEqual(["Line one", "Line two"]);
    expect(breakLines("A\n\nB", 500, font(), measure)).toEqual(["A", "", "B"]);
    expect(breakLines("  wide   gaps  ", 500, font(), measure)).toEqual(["wide gaps"]);
  });
});

describe("fitting text", () => {
  const width = (line: string, size: number) => measure(line, font(size));

  it("shrinks text before it truncates", () => {
    const text = "Big summer sale on everything";
    const box = { width: 200, height: 60 };
    expect(breakLines(text, box.width, font(40), measure).length * 40 * 1.2).toBeGreaterThan(box.height);
    const fitted = fitText(text, box, style({ minSize: 10 }), measure);
    expect(fitted.truncated).toBe(false);
    expect(fitted.size).toBeLessThan(40);
    expect(fitted.size).toBeGreaterThanOrEqual(10);
    expect(fitted.height).toBeLessThanOrEqual(box.height);
    expect(fitted.height).toBe(fitted.lines.length * fitted.lineHeightPx);
    expect(fitted.lines.join(" ")).toBe(text);
  });

  it("does not lose a last line to a box a rounding hair short of it", () => {
    // Boxes are stored as fractions of the canvas rounded to 1e-5: one measured to
    // hold four lines at the smallest size can come back ~0.003 px short.
    const text = "Everything you need to know about booking a quiet room, a window seat or a whole team table";
    const lines = breakLines(text, 300, font(20), measure).length;
    const box = { width: 300, height: lines * 20 * 1.06 - 0.003 };
    const fitted = fitText(text, box, style({ size: 20, minSize: 20, lineHeight: 1.06 }), measure);
    expect(fitted.truncated).toBe(false);
    expect(fitted.lines.join(" ")).toBe(text);
    // A whole line short is still too short.
    expect(fitText(text, { width: 300, height: (lines - 1) * 20 * 1.06 }, style({ size: 20, minSize: 20, lineHeight: 1.06 }), measure).truncated).toBe(true);
  });

  it("keeps the starting size when the text already fits", () => {
    const fitted = fitText("Sale", { width: 500, height: 100 }, style(), measure);
    expect(fitted).toEqual({ size: 40, lines: ["Sale"], truncated: false, shrunk: false, overflow: false, lineHeightPx: 48, height: 48 });
  });

  it("never goes below the minimum size, and truncates with an ellipsis that fits", () => {
    const text = "This headline is far too long to ever fit inside such a small box";
    const box = { width: 150, height: 60 };
    const fitted = fitText(text, box, style({ minSize: 20 }), measure);
    expect(fitted.size).toBe(20);
    expect(fitted.truncated).toBe(true);
    expect(fitted.lines).toHaveLength(2);
    expect(fitted.lines.at(-1)?.endsWith("…")).toBe(true);
    for (const line of fitted.lines) expect(width(line, fitted.size)).toBeLessThanOrEqual(box.width);
    expect(fitted.height).toBeLessThanOrEqual(box.height);
  });

  it("drops a trailing space before the ellipsis", () => {
    // At 20 px, "Hello a" is 72 px, so it is the first line; "Hello a…" is
    // too wide, and dropping the "a" leaves "Hello " before the ellipsis.
    const fitted = fitText("Hello a world", { width: 72, height: 24 }, style({ size: 20, minSize: 20, lineHeight: 1 }), measure);
    expect(fitted.lines).toEqual(["Hello…"]);
  });

  it("shrinks rather than split a word, and splits only at the minimum size", () => {
    // "Wonderful" is 9 letters: 198 px at 40 px, 99 px at 20 px.
    const shrunk = fitText("Wonderful", { width: 120, height: 200 }, style(), measure);
    expect(shrunk.lines).toEqual(["Wonderful"]);
    expect(shrunk.truncated).toBe(false);
    const split = fitText("Wonderful", { width: 60, height: 200 }, style(), measure);
    expect(split.size).toBe(20);
    expect(split.lines.join("")).toBe("Wonderful");
    expect(split.lines.length).toBeGreaterThan(1);
  });

  it("respects maxLines", () => {
    const text = "One two three four five six";
    const box = { width: 160, height: 1000 };
    const shrunk = fitText(text, box, style({ maxLines: 2, minSize: 10 }), measure);
    expect(shrunk.lines.length).toBeLessThanOrEqual(2);
    expect(shrunk.truncated).toBe(false);
    const cut = fitText(text, box, style({ maxLines: 1, minSize: 30 }), measure);
    expect(cut.lines).toHaveLength(1);
    expect(cut.truncated).toBe(true);
    expect(cut.lines[0]?.endsWith("…")).toBe(true);
  });

  it("gives no lines for empty text", () => {
    expect(fitText("", { width: 100, height: 100 }, style(), measure)).toMatchObject({ lines: [], truncated: false, height: 0 });
    expect(fitText("  \n\t ", { width: 100, height: 100 }, style(), measure)).toMatchObject({ lines: [], truncated: false });
  });

  it("gives no lines for a box with no room", () => {
    expect(fitText("Hello", { width: 0, height: 100 }, style(), measure)).toMatchObject({ lines: [], truncated: true });
    expect(fitText("Hello", { width: 100, height: -5 }, style(), measure)).toMatchObject({ lines: [], truncated: true });
    expect(fitText("", { width: 0, height: 0 }, style(), measure)).toMatchObject({ lines: [], truncated: false });
    // Taller than the box even at the minimum size.
    expect(fitText("Hello", { width: 500, height: 10 }, style(), measure)).toMatchObject({ lines: [], truncated: true });
  });

  it("adds letter spacing to the width", () => {
    const plain = fitText("Spacing", { width: 120, height: 100 }, style({ size: 20, minSize: 10 }), measure);
    // 0.5 em adds 10 px after each of the seven letters (Konva aligns as if the last had it too): 77 + 70 px.
    const spaced = fitText("Spacing", { width: 120, height: 100 }, style({ size: 20, minSize: 10, letterSpacing: 0.5 }), measure);
    expect(plain.size).toBe(20);
    expect(spaced.size).toBeLessThan(20);
  });

  it("counts spacing after every character, as Konva aligns the line", () => {
    expect(measureLine("Spacing", font(20), measure, { letterSpacingPx: 10 })).toBeCloseTo(77 + 70);
    // Exactly as wide as the box with the spacing counted: it fits at full size, one px less and it does not.
    const exact = fitText("Spacing", { width: 147, height: 100 }, style({ size: 20, minSize: 10, letterSpacing: 0.5 }), measure);
    expect(exact).toMatchObject({ size: 20, lines: ["Spacing"] });
    const tight = fitText("Spacing", { width: 146, height: 100 }, style({ size: 20, minSize: 10, letterSpacing: 0.5 }), measure);
    expect(tight.size).toBeLessThan(20);
  });

  it("keeps every spaced or outlined line inside the box", () => {
    const text = "Limited time offer on every spring collection item";
    const extras: Pick<FitStyle, "letterSpacing" | "outline">[] = [{ letterSpacing: 0.12 }, { outline: 0.04 }, { letterSpacing: 0.3, outline: 0.02 }];
    for (const extra of extras) {
      const fit = fitText(text, { width: 180, height: 200 }, style({ size: 30, minSize: 12, ...extra }), measure);
      const px = { letterSpacingPx: (extra.letterSpacing ?? 0) * fit.size, outlinePx: (extra.outline ?? 0) * fit.size };
      for (const line of fit.lines) expect(measureLine(line, font(fit.size), measure, px)).toBeLessThanOrEqual(180.001);
    }
  });
});

describe("fitting generated text", () => {
  // A small seeded generator, so a failure always reproduces.
  function random(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const WORDS = [
    "봄맞이", "할인", "이벤트", "지금", "바로", "만나보세요", "새로운", "컬렉션", "한정", "수량",
    "Spring", "sale", "new", "collection", "limited", "offer", "today", "only", "20%", "off!",
  ];

  it("keeps every line inside the box for a few hundred strings", () => {
    const next = random(20261202);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    const seen = { truncated: 0, shrunk: 0, whole: 0 };
    for (let run = 0; run < 400; run += 1) {
      const words = Array.from({ length: 1 + Math.floor(next() * 14) }, () => pick(WORDS));
      const text = words.map((word, i) => (i > 0 && next() < 0.08 ? `\n${word}` : word)).join(" ");
      const box = { width: 80 + next() * 320, height: 20 + next() * 280 };
      const size = 20 + next() * 40;
      const fitStyle = style({
        size,
        minSize: size * 0.5,
        lineHeight: 1 + next() * 0.6,
        maxLines: next() < 0.3 ? 1 + Math.floor(next() * 3) : undefined,
      });
      const fitted = fitText(text, box, fitStyle, measure);
      const context = JSON.stringify({ text, box, fitStyle, fitted });

      expect(fitted.size, context).toBeGreaterThanOrEqual(fitStyle.minSize);
      expect(fitted.size, context).toBeLessThanOrEqual(fitStyle.size);
      expect(fitted.height, context).toBeCloseTo(fitted.lines.length * fitted.lineHeightPx, 6);
      expect(fitted.height, context).toBeLessThanOrEqual(box.height + 0.001);
      if (fitStyle.maxLines !== undefined) expect(fitted.lines.length, context).toBeLessThanOrEqual(fitStyle.maxLines);
      for (const line of fitted.lines) {
        expect(width(line, fitted.size), context).toBeLessThanOrEqual(box.width + 0.001);
        expect(line, context).toBe(line.trim());
      }
      if (fitted.truncated) seen.truncated += 1;
      else if (fitted.size < fitStyle.size) seen.shrunk += 1;
      else seen.whole += 1;
      if (fitted.truncated) {
        if (fitted.lines.length > 0) expect(fitted.lines.at(-1)?.endsWith("…"), context).toBe(true);
      } else {
        expect(withoutSpace(fitted.lines.join("")), context).toBe(withoutSpace(text));
      }
    }
    // The generated cases reach every outcome.
    expect(Math.min(seen.truncated, seen.shrunk, seen.whole)).toBeGreaterThan(20);
  });

  function width(line: string, size: number) {
    return measure(line, font(size));
  }
});

describe("fitting text that must stay whole", () => {
  // 19 letters and 4 spaces: 11.65 em in this measure.
  const label = "Learn more with a quote";
  const whole = (overrides: Partial<FitStyle> = {}) => style({ size: 20, minSize: 16, maxLines: 1, whole: true, ...overrides });
  const widthAt = (line: string, size: number) => measure(line, font(size));

  it("shrinks below its minimum size on one line before anything else, and says so", () => {
    const box = { width: 160, height: 30 };
    expect(widthAt(label, 16)).toBeGreaterThan(box.width);
    const fitted = fitText(label, box, whole(), measure);
    expect(fitted).toMatchObject({ lines: [label], truncated: false, shrunk: true, overflow: false });
    expect(fitted.size).toBeLessThan(16);
    expect(fitted.size).toBeGreaterThanOrEqual(16 * WHOLE_FLOOR);
    expect(widthAt(label, fitted.size)).toBeLessThanOrEqual(box.width + 0.001);
  });

  it("takes a second line once shrinking to its floor is not enough, as large as it then fits", () => {
    const box = { width: 100, height: 30 };
    expect(widthAt(label, 16 * WHOLE_FLOOR)).toBeGreaterThan(box.width);
    const fitted = fitText(label, box, whole(), measure);
    expect(fitted).toMatchObject({ truncated: false, overflow: false });
    expect(fitted.lines).toHaveLength(2);
    expect(fitted.lines.join(" ")).toBe(label);
    expect(fitted.size).toBeGreaterThanOrEqual(16 * WHOLE_FLOOR);
    expect(fitted.height).toBeLessThanOrEqual(box.height + 0.001);
    for (const line of fitted.lines) expect(widthAt(line, fitted.size)).toBeLessThanOrEqual(box.width + 0.001);
  });

  it("stops at its floor and reports it rather than shrink until nobody can read it, never ending in an ellipsis", () => {
    for (const box of [{ width: 40, height: 12 }, { width: 25, height: 4 }, { width: 3, height: 1 }]) {
      const fitted = fitText(label, box, whole(), measure);
      expect(fitted).toMatchObject({ size: 16 * WHOLE_FLOOR, truncated: false, shrunk: true, overflow: true });
      expect(fitted.lines.join(" ").replace(/\s+/g, "")).toBe(withoutSpace(label));
      expect(fitted.lines.join("")).not.toContain("…");
      expect(fitted.height).toBeCloseTo(fitted.lines.length * fitted.lineHeightPx, 9);
    }
    // Wrapped to the box's width where words allow, so it runs past the box downwards rather than sideways.
    const narrow = fitText(label, { width: 40, height: 12 }, whole(), measure);
    expect(narrow.lines).toEqual(["Learn", "more", "with a", "quote"]);
    for (const line of narrow.lines) expect(widthAt(line, narrow.size)).toBeLessThanOrEqual(40 + 0.001);
    expect(narrow.height).toBeGreaterThan(12);
  });

  it("fits as before when it already fits, and leaves other text to truncate as before", () => {
    const fits = fitText("Shop now", { width: 200, height: 30 }, whole(), measure);
    expect(fits).toEqual(fitText("Shop now", { width: 200, height: 30 }, whole({ whole: false }), measure));
    expect(fits).toMatchObject({ shrunk: false, overflow: false });
    const cut = fitText(label, { width: 100, height: 30 }, whole({ whole: false }), measure);
    expect(cut).toMatchObject({ truncated: true, shrunk: false, overflow: false });
    expect(cut.lines.at(-1)?.endsWith("…")).toBe(true);
  });

  it("is what a button's label gets when a scene is drawn, and is reported when it is too long even so", () => {
    const layer: TextLayer = {
      id: "cta",
      type: "text",
      slot: "cta",
      x: 0.1,
      y: 0.8,
      width: 0.2,
      height: 0.08,
      text: label,
      style: { font: "noto-sans-kr", weight: 700, size: 0.03, minSize: 0.024, color: "#ffffff", align: "center", verticalAlign: "middle", lineHeight: 1.1, maxLines: 1 },
    };
    const tooLong = "Call us today to book your free consultation with our team";
    const scene: Scene = {
      ratio: "1:1",
      background: "#111111",
      layers: [layer, { ...layer, id: "subhead", slot: "subhead", y: 0.6 }, { ...layer, id: "long", y: 0.3, width: 0.12, height: 0.04, text: tooLong }],
    };
    const prepared = prepareScene(scene, measure);
    // Below its minimum size but whole: shrunk, not a failure to fit.
    expect(prepared.text.cta).toMatchObject({ truncated: false, shrunk: true, overflow: false });
    expect(prepared.text.cta?.lines.join(" ")).toBe(label);
    // Too long even at its floor: drawn whole at the floor and listed with the text that did not fit.
    expect(prepared.text.long).toMatchObject({ truncated: false, shrunk: true, overflow: true, size: 0.024 * 540 * WHOLE_FLOOR });
    expect(prepared.text.long?.lines.join(" ")).toBe(tooLong);
    expect(prepared.truncated).toEqual(["subhead", "long"]);
    expect(prepared.shrunk).toEqual(["cta", "long"]);
    // Centred on its button and running past it both ways, rather than hanging off its bottom.
    const long = prepared.text.long!;
    expect(long.height).toBeGreaterThan(0.04 * 540);
    const spec = nodeSpecs(prepared, { photos: {}, logo: null }).find((node) => node.id === "long");
    expect(spec?.attrs.y).toBeCloseTo(0.3 * 540 + (0.04 * 540 - long.height) / 2, 6);
  });
});
