import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS } from "@/lib/brand/defaults";
import { brandKitSchema } from "@/lib/brand/schema";
import { bestTextOn, contrastRatio, normalizeHex } from "@/lib/design/color";
import { BODY_FONT_KEYS, fontStack, fontWeight, HEADING_FONT_KEYS } from "@/lib/design/fonts";
import { brandSampleScene } from "@/lib/design/sample";
import { RATIOS, type Ratio } from "@/lib/design/scene";

describe("colours", () => {
  it.each([
    ["#ABC", "#aabbcc"],
    ["abc", "#aabbcc"],
    ["#0F766E", "#0f766e"],
    [" 0f766e ", "#0f766e"],
    ["#0f766", null],
    ["red", null],
    ["#ggg", null],
    ["", null],
  ])("normalises %j to %j", (input, expected) => {
    expect(normalizeHex(input)).toBe(expected);
  });

  it("measures contrast as WCAG does", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#ffffff", "#777777")).toBe(contrastRatio("#777777", "#ffffff"));
  });

  it("picks the text colour that reads best", () => {
    expect(bestTextOn("#c2410c", ["#ffffff", "#111827"])).toBe("#ffffff");
    expect(bestTextOn("#f59e0b", ["#ffffff", "#111827"])).toBe("#111827");
  });

  it("has defaults whose text is readable", () => {
    expect(contrastRatio(DEFAULT_COLORS.text, DEFAULT_COLORS.background)).toBeGreaterThan(4.5);
    expect(contrastRatio("#ffffff", DEFAULT_COLORS.accent)).toBeGreaterThan(4.5);
  });
});

describe("fonts", () => {
  it("keeps display faces out of body text", () => {
    expect(HEADING_FONT_KEYS).toContain("black-han-sans");
    expect(BODY_FONT_KEYS).not.toContain("black-han-sans");
    expect(BODY_FONT_KEYS.every((key) => HEADING_FONT_KEYS.includes(key))).toBe(true);
  });

  it("names the family with a fallback, and only weights the font has", () => {
    expect(fontStack("nanum-myeongjo")).toBe('"Nanum Myeongjo", serif');
    expect(fontWeight("noto-sans-kr", 700)).toBe(700);
    expect(fontWeight("gowun-dodum", 700)).toBe(400);
  });
});

describe("saving a kit", () => {
  const valid = {
    colors: { primary: "#0F766E", secondary: "#5b6b7f", accent: "#c2410c", background: "#fff", text: "#111827" },
    fonts: { heading: "black-han-sans", body: "noto-sans-kr" },
    voiceNotes: "  Warm.  ",
  };

  it("stores colours as lower-case six-digit codes and trims the notes", () => {
    const parsed = brandKitSchema.parse(valid);
    expect(parsed.colors).toEqual({
      primary: "#0f766e",
      secondary: "#5b6b7f",
      accent: "#c2410c",
      background: "#ffffff",
      text: "#111827",
    });
    expect(parsed.voiceNotes).toBe("Warm.");
  });

  it.each([
    ["a colour name", { ...valid, colors: { ...valid.colors, accent: "orange" } }],
    ["a display font for body text", { ...valid, fonts: { heading: "noto-sans-kr", body: "black-han-sans" } }],
    ["an unknown font", { ...valid, fonts: { heading: "papyrus", body: "noto-sans-kr" } }],
    ["notes over 2,000 characters", { ...valid, voiceNotes: "x".repeat(2001) }],
  ])("refuses %s", (_label, input) => {
    expect(brandKitSchema.safeParse(input).success).toBe(false);
  });
});

describe("the sample design", () => {
  const copy = { headline: "Autumn sale", subhead: "20% off", cta: "Shop now" };
  const look = {
    colors: { ...DEFAULT_COLORS, primary: "#0f766e", secondary: "#7c2d12", accent: "#f59e0b" },
    fonts: { heading: "black-han-sans" as const, body: "nanum-myeongjo" as const },
    hasLogo: true,
  };

  it.each(Object.keys(RATIOS) as Ratio[])("keeps every layer on the %s canvas", (ratio) => {
    const scene = brandSampleScene(look, copy, ratio);
    expect(scene.ratio).toBe(ratio);
    for (const layer of scene.layers) {
      expect(layer.x).toBeGreaterThanOrEqual(0);
      expect(layer.y).toBeGreaterThanOrEqual(0);
      expect(layer.x + layer.width).toBeLessThanOrEqual(1);
      expect(layer.y + layer.height).toBeLessThanOrEqual(1);
    }
  });

  it.each(Object.keys(RATIOS) as Ratio[])("keeps text off the colour band on the %s canvas", (ratio) => {
    const scene = brandSampleScene(look, copy, ratio);
    const band = scene.layers.find((layer) => layer.id === "band")!;
    for (const layer of scene.layers.filter((l) => l.type === "text" || l.type === "logo")) {
      const apart =
        layer.x + layer.width <= band.x ||
        band.x + band.width <= layer.x ||
        layer.y + layer.height <= band.y ||
        band.y + band.height <= layer.y;
      expect(apart, `${layer.id} overlaps the band`).toBe(true);
    }
  });

  it("uses the kit's colours, fonts and logo in the spec's slots", () => {
    const scene = brandSampleScene(look, copy);
    expect(scene.background).toBe(DEFAULT_COLORS.background);
    const byId = Object.fromEntries(scene.layers.map((layer) => [layer.id, layer]));
    expect(byId.headline).toMatchObject({ type: "text", slot: "headline", text: "Autumn sale", style: { font: "black-han-sans", color: DEFAULT_COLORS.text } });
    expect(byId.subhead).toMatchObject({ slot: "subhead", style: { font: "nanum-myeongjo", color: "#7c2d12" } });
    expect(byId.cta).toMatchObject({ style: { font: "nanum-myeongjo" } });
    expect(byId.band).toMatchObject({ type: "shape", style: { fill: "#0f766e" } });
    expect(byId["cta-button"]).toMatchObject({ type: "shape", style: { fill: "#f59e0b" } });
    // Dark text reads better than white on that light accent.
    expect(byId.cta).toMatchObject({ slot: "cta", style: { color: DEFAULT_COLORS.text } });
    expect(byId.logo).toMatchObject({ type: "logo", slot: "logo" });
  });

  it("has no logo layer without a logo", () => {
    const scene = brandSampleScene({ ...look, hasLogo: false }, copy);
    expect(scene.layers.some((layer) => layer.type === "logo")).toBe(false);
  });
});

describe("text from a textarea", () => {
  it("counts each line break once, as the textarea did", () => {
    // 1,000 lines of one letter: 1,999 characters with LF, 2,998 with CRLF.
    const note = Array.from({ length: 1000 }, () => "a").join("\r\n");
    const parsed = brandKitSchema.parse({
      colors: DEFAULT_COLORS,
      fonts: { heading: "noto-sans-kr", body: "noto-sans-kr" },
      voiceNotes: note,
    });
    expect(parsed.voiceNotes).not.toContain("\r");
    expect(parsed.voiceNotes).toHaveLength(1999);
  });
});
