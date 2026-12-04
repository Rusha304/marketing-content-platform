import { describe, expect, it } from "vitest";
import { brandColorsSchema } from "@/lib/brand/schema";
import { colorsFromPalette, paletteHexes } from "@/lib/brand/palette";
import { contrastRatio, MIN_TEXT_CONTRAST, relativeLuminance } from "@/lib/design/color";

// The palette the style read gave for the Sample-ro workspace.
const sampleRo = {
  palette: ["Deep teal #1F4E5F", "Warm sand #E9DCC9", "Terracotta #C8553D", "Off-white #FAF7F2"],
  imagery: "",
  layout: "",
};

describe("brand colours from the style profile's palette", () => {
  it("assigns each colour its role", () => {
    const colors = colorsFromPalette(sampleRo)!;
    expect(colors.primary).toBe("#1f4e5f");
    expect(colors.accent).toBe("#c8553d");
    expect(colors.background).toBe("#faf7f2");
    expect(colors.secondary).toBe("#e9dcc9");
    // Text is near-black, from primary's hue, and reads on the page.
    expect(relativeLuminance(colors.text)).toBeLessThan(0.02);
    expect(contrastRatio(colors.text, colors.background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrastRatio("#ffffff", colors.primary)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    // The kit's own validation accepts it.
    expect(brandColorsSchema.safeParse(colors).success).toBe(true);
  });

  it("does not depend on the order the palette lists them in", () => {
    const shuffled = { palette: [...sampleRo.palette].reverse() };
    expect(colorsFromPalette(shuffled)).toEqual(colorsFromPalette(sampleRo));
  });

  it("reads hex codes inside words, in either case and short form, once each", () => {
    expect(paletteHexes({ palette: ["teal #1F4E5F and again #1f4e5f", "white #FFF", "sand", 7, "#12345 is not one"] })).toEqual([
      "#1f4e5f",
      "#ffffff",
    ]);
  });

  it("needs at least two hex codes; bare colour names are not guessed at", () => {
    expect(colorsFromPalette({ palette: ["Deep teal", "Warm sand", "Terracotta"] })).toBeNull();
    expect(colorsFromPalette({ palette: ["Deep teal #1F4E5F"] })).toBeNull();
    expect(colorsFromPalette({})).toBeNull();
    expect(colorsFromPalette(null)).toBeNull();
    expect(colorsFromPalette({ palette: "#1F4E5F #FAF7F2" })).toBeNull();
  });

  it("fills the roles from two colours", () => {
    const colors = colorsFromPalette({ palette: ["#1F4E5F", "#FAF7F2"] })!;
    expect(colors.primary).toBe("#1f4e5f");
    expect(colors.background).toBe("#faf7f2");
    // No second colour for the accent: a tint of primary that still shows on it.
    expect(contrastRatio(colors.accent, colors.primary)).toBeGreaterThanOrEqual(3);
    expect(brandColorsSchema.safeParse(colors).success).toBe(true);
  });

  it("keeps every pairing readable when the palette is all bright colours", () => {
    // No light colour for a page, and a primary too light for white text.
    const colors = colorsFromPalette({ palette: ["Sunshine #FFD23F", "Lime #7BD389", "Coral #FF6B6B"] })!;
    expect(contrastRatio("#ffffff", colors.primary)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrastRatio(colors.text, colors.background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(brandColorsSchema.safeParse(colors).success).toBe(true);
  });
});
