import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");

const KOREAN_FACES = ["Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR"];

/** The font-family a `:lang(tag) { … }` rule of its own sets, or null. */
function langFontFamily(tag: string): string | null {
  for (const match of css.matchAll(new RegExp(`:lang\\(${tag}\\)\\s*\\{([^}]*)\\}`, "g"))) {
    const family = /font-family:\s*([^;]+);/.exec(match[1]!);
    if (family) return family[1]!.trim();
  }
  return null;
}

describe("page fonts for Japanese and Chinese copy", () => {
  // The Korean faces in --font-sans draw kanji and kana in Korean forms.
  it.each(["ja", "zh"])("%s has its own font-family, Geist first and no Korean face", (tag) => {
    const family = langFontFamily(tag);
    expect(family).not.toBeNull();
    expect(family).toMatch(/^var\(--font-geist-sans\),/);
    for (const face of KOREAN_FACES) expect(family).not.toContain(face);
  });

  it("names each language's own faces", () => {
    expect(langFontFamily("ja")).toContain('"Hiragino Sans"');
    expect(langFontFamily("ja")).toContain('"Noto Sans JP"');
    expect(langFontFamily("zh")).toContain('"PingFang SC"');
    expect(langFontFamily("zh")).toContain('"Noto Sans SC"');
  });
});
