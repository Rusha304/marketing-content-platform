import { describe, expect, it } from "vitest";
import { IMAGE_SIZES } from "@/lib/channels/specs";
import type { Measure } from "@/lib/design/fit";
import { baseSize, CANVAS_ID, containBox, coverCrop, EXPORT_PIXEL_RATIO, nodeSpecs, prepareScene } from "@/lib/design/render";
import type { Scene, TextLayer } from "@/lib/design/scene";

/** Every character is half its font size wide. */
const measure: Measure = (text, font) => Array.from(text).length * font.size * 0.5;

const text = (extra: Partial<TextLayer> = {}): TextLayer => ({
  id: "headline",
  type: "text",
  slot: "headline",
  x: 0.1,
  y: 0.1,
  width: 0.8,
  height: 0.8,
  text: "one two three four five six seven eight nine ten",
  style: { font: "noto-sans-kr", weight: 700, size: 0.1, minSize: 0.1, color: "#111111", align: "left", verticalAlign: "top", lineHeight: 1.2 },
  ...extra,
});

describe("drawing a scene", () => {
  it("lays out at half the channel size, so a 2x export is exactly the channel size", () => {
    for (const ratio of Object.keys(IMAGE_SIZES) as (keyof typeof IMAGE_SIZES)[]) {
      const base = baseSize(ratio);
      expect({ width: base.width * EXPORT_PIXEL_RATIO, height: base.height * EXPORT_PIXEL_RATIO }).toEqual(IMAGE_SIZES[ratio]);
    }
  });

  it("hands Konva every fitted line, with no height that could drop the last one", () => {
    const scene: Scene = { ratio: "1:1", background: "#ffffff", layers: [text({ text: "word ".repeat(30).trim() })] };
    const prepared = prepareScene(scene, measure);
    expect(prepared.text.headline!.lines.length).toBeGreaterThanOrEqual(6);
    const spec = nodeSpecs(prepared, { photos: {}, logo: null }).find((node) => node.id === "headline");
    expect(spec?.kind).toBe("text");
    expect(spec && "height" in spec.attrs).toBe(false);
    expect(spec?.kind === "text" && spec.attrs.text.split("\n")).toEqual(prepared.text.headline!.lines);
  });

  it("draws the canvas first and every layer in scene order", () => {
    const scene: Scene = {
      ratio: "1:1",
      background: "#ffffff",
      layers: [
        { id: "panel", type: "shape", x: 0, y: 0, width: 1, height: 0.5, style: { fill: "#222222", radius: 0, opacity: 1 } },
        text({ style: { ...text().style, color: "#ffffff" } }),
      ],
    };
    const ids = nodeSpecs(prepareScene(scene, measure), { photos: {}, logo: null }).map((node) => node.id);
    expect(ids[0]).toBe(CANVAS_ID);
    expect(ids.indexOf("panel")).toBeLessThan(ids.indexOf("headline"));
  });

  it("fits a scrim to the lines drawn, not the whole text box", () => {
    // White text on white needs a scrim; one short line in a tall box gets a band, not a slab.
    const scene: Scene = { ratio: "1:1", background: "#ffffff", layers: [text({ text: "Hi", style: { ...text().style, color: "#ffffff" } })] };
    const prepared = prepareScene(scene, measure);
    const scrim = prepared.scene.layers.find((layer) => layer.type === "shape" && layer.scrimFor === "headline");
    expect(scrim).toBeDefined();
    expect(scrim!.height).toBeLessThan(0.3);
    expect(scrim!.width).toBeLessThan(0.3);
  });

  it("measures, sizes the scrim for and draws a Japanese headline bold, though the kit's display font has only 400", () => {
    const weights = new Set<number>();
    const recording: Measure = (value, font) => {
      weights.add(font.weight);
      return measure(value, font);
    };
    // White on white, so a scrim is fitted to the measured lines too.
    const style = { ...text().style, font: "black-han-sans" as const, weight: 700 as const, color: "#ffffff" };
    const headline = (scene: Scene) => nodeSpecs(prepareScene(scene, recording), { photos: {}, logo: null }).find((node) => node.id === "headline");

    const japanese: Scene = { ratio: "1:1", background: "#ffffff", language: "ja", layers: [text({ text: "期間限定セール", style })] };
    const drawn = headline(japanese);
    expect(drawn?.kind === "text" && drawn.attrs.fontFamily).toMatch(/^"Noto Sans JP"/);
    expect(drawn?.kind === "text" && drawn.attrs.fontStyle).toBe("700");
    expect([...weights]).toEqual([700]);

    // Korean is drawn in the kit's font, which has no bold to ask for.
    weights.clear();
    const korean = headline({ ...japanese, language: "ko", layers: [text({ text: "봄맞이 세일", style })] });
    expect(korean?.kind === "text" && korean.attrs.fontStyle).toBe("400");
    expect([...weights]).toEqual([400]);
  });

  it("crops a photo to fill its box around the focus point, and contains a logo", () => {
    expect(coverCrop({ width: 2000, height: 1000 }, { width: 100, height: 100 }, { x: 0.5, y: 0.5 })).toEqual({ x: 500, y: 0, width: 1000, height: 1000 });
    expect(coverCrop({ width: 2000, height: 1000 }, { width: 100, height: 100 }, { x: 0, y: 0.5 }).x).toBe(0);
    expect(containBox({ width: 200, height: 100 }, { x: 0, y: 0, width: 100, height: 100 }, "left")).toEqual({ x: 0, y: 25, width: 100, height: 50 });
  });
});
