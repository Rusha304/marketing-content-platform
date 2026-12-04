import { describe, expect, it } from "vitest";
import { IMAGE_SIZES } from "@/lib/channels/specs";
import type { Measure } from "@/lib/design/fit";
import { measureLine } from "@/lib/design/fit";
import { baseSize, blobPoints, CANVAS_ID, containBox, coverCrop, EXPORT_PIXEL_RATIO, nodeSpecs, prepareScene, type NodeSpec } from "@/lib/design/render";
import type { ImageLayer, Scene, ShapeLayer, TextLayer } from "@/lib/design/scene";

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

describe("drawing the style fields", () => {
  // 1:1 lays out at 540 px square.
  const SIZE = 540;
  const shape = (style: Partial<ShapeLayer["style"]>, extra: Partial<ShapeLayer> = {}): ShapeLayer => ({
    id: "art",
    type: "shape",
    x: 0.1,
    y: 0.2,
    width: 0.5,
    height: 0.25,
    style: { fill: "#336699", radius: 0, opacity: 1, ...style },
    ...extra,
  });
  const drawn = (layers: Scene["layers"], photos: Record<string, ImageBitmap> = {}): Record<string, NodeSpec> => {
    const specs = nodeSpecs(prepareScene({ ratio: "1:1", background: "#ffffff", layers }, measure), { photos, logo: null });
    return Object.fromEntries(specs.map((spec) => [spec.id, spec]));
  };
  const attrs = (spec: NodeSpec | undefined) => (spec?.attrs ?? {}) as unknown as Record<string, unknown>;

  it("leaves a plain rectangle as it was, with no turn or gradient keys", () => {
    const rect = drawn([shape({})]).art;
    expect(rect).toEqual({ kind: "rect", id: "art", attrs: { x: 54, y: 108, width: 270, height: 135, fill: "#336699", opacity: 1, cornerRadius: 0 } });
  });

  it("turns a shape about its box's centre", () => {
    const rect = attrs(drawn([shape({ rotation: 12 })]).art);
    expect(rect).toMatchObject({ x: 54 + 135, y: 108 + 67.5, offsetX: 135, offsetY: 67.5, rotation: 12 });
  });

  it("runs a linear gradient across the box at its angle, without the solid fill", () => {
    const stops = [
      { at: 1, color: "#ffffff", opacity: 0.5 },
      { at: 0, color: "#000000" },
    ];
    const rect = attrs(drawn([shape({ gradient: { type: "linear", angle: 0, stops } })]).art);
    expect(rect.fill).toBeUndefined();
    expect(rect.fillPriority).toBe("linear-gradient");
    expect(rect.fillLinearGradientStartPoint).toEqual({ x: 0, y: 67.5 });
    expect(rect.fillLinearGradientEndPoint).toEqual({ x: 270, y: 67.5 });
    // In order, with the stop's opacity carried in its colour.
    expect(rect.fillLinearGradientColorStops).toEqual([0, "#000000", 1, "rgba(255, 255, 255, 0.5)"]);
  });

  it("spreads a radial gradient from its centre, about the centre of a centred node", () => {
    const ellipse = attrs(drawn([shape({ kind: "ellipse", gradient: { type: "radial", center: { x: 0.25, y: 0.5 }, radius: 0.5, stops: [{ at: 0, color: "#000000" }] } })]).art);
    expect(ellipse).toMatchObject({ x: 189, y: 175.5, radiusX: 135, radiusY: 67.5, fillPriority: "radial-gradient" });
    // A quarter across the box, in coordinates centred on the ellipse.
    expect(ellipse.fillRadialGradientStartPoint).toEqual({ x: -135 + 67.5, y: 0 });
    expect(ellipse.fillRadialGradientEndRadius).toBe(135);
  });

  it("draws a burst as a star, a ring by its thickness, with outline and blend", () => {
    const specs = drawn([
      shape({ kind: "burst", points: 22, depth: 0.86, stroke: { color: "#000000", width: 0.01 }, blend: "multiply" }, { id: "burst" }),
      shape({ kind: "ring", depth: 0.1 }, { id: "ring" }),
    ]);
    expect(specs.burst?.kind).toBe("star");
    expect(attrs(specs.burst)).toMatchObject({ numPoints: 22, outerRadius: 67.5, innerRadius: 0.86 * 67.5, stroke: "#000000", strokeWidth: 5.4, globalCompositeOperation: "multiply" });
    expect(specs.ring?.kind).toBe("ring");
    expect(attrs(specs.ring)).toMatchObject({ outerRadius: 67.5 });
    expect(attrs(specs.ring).innerRadius).toBeCloseTo(0.9 * 67.5);
  });

  it("draws the same blob for the same seed, inside its box", () => {
    expect(blobPoints(7, 200, 100)).toEqual(blobPoints(7, 200, 100));
    expect(blobPoints(7, 200, 100)).not.toEqual(blobPoints(8, 200, 100));
    const blob = attrs(drawn([shape({ kind: "blob", seed: 7 })]).art);
    expect(drawn([shape({ kind: "blob", seed: 7 })]).art?.kind).toBe("blob");
    expect(blob).toMatchObject({ closed: true, x: 189, y: 175.5 });
    const points = blob.points as number[];
    points.forEach((value, i) => expect(Math.abs(value)).toBeLessThanOrEqual(i % 2 === 0 ? 135 : 67.5));
  });

  it("tiles a pattern's marks inside its box, a fifth of the spacing in size", () => {
    for (const kind of ["dots", "lines", "grid"] as const) {
      const spec = drawn([shape({ kind, spacing: 0.05 })]).art;
      expect(spec?.kind).toBe("pattern");
      const { dots, polys, width, height, sceneFunc } = attrs(spec) as { dots: number[]; polys: number[][]; width: number; height: number; sceneFunc: unknown };
      expect(typeof sceneFunc).toBe("function");
      expect(dots.length + polys.length).toBeGreaterThan(0);
      for (let i = 0; i < dots.length; i += 3) {
        const [x, y, r] = [dots[i]!, dots[i + 1]!, dots[i + 2]!];
        expect(r).toBeCloseTo((0.05 * SIZE) / 5 / 2);
        expect(x - r).toBeGreaterThanOrEqual(0);
        expect(x + r).toBeLessThanOrEqual(width);
        expect(y - r).toBeGreaterThanOrEqual(0);
        expect(y + r).toBeLessThanOrEqual(height);
      }
    }
  });

  it("draws text in capitals, spaced and outlined as fitted, with a shadow, turned about its box", () => {
    const style = { ...text().style, uppercase: true, letterSpacing: 0.1, outline: 0.05, rotation: -6, shadow: { color: "#000000", opacity: 0.4, blur: 0.02 } };
    const layer = text({ text: "spring sale on now", style });
    const prepared = prepareScene({ ratio: "1:1", background: "#ffffff", layers: [layer] }, measure);
    const fit = prepared.text.headline!;
    expect(fit.lines.join(" ")).toBe("SPRING SALE ON NOW");
    const spec = attrs(nodeSpecs(prepared, { photos: {}, logo: null }).find((node) => node.id === "headline"));
    expect(spec).toMatchObject({
      letterSpacing: 0.1 * fit.size,
      fillEnabled: false,
      stroke: "#111111",
      strokeWidth: 0.05 * fit.size,
      shadowColor: "#000000",
      shadowOpacity: 0.4,
      shadowBlur: 0.02 * SIZE,
      rotation: -6,
      x: 0.5 * SIZE,
      y: 0.5 * SIZE,
      offsetX: 0.4 * SIZE,
      offsetY: 0.4 * SIZE,
    });
    for (const line of fit.lines) {
      const width = measureLine(line, { family: "", weight: 700, size: fit.size }, measure, { letterSpacingPx: 0.1 * fit.size, outlinePx: 0.05 * fit.size });
      expect(width).toBeLessThanOrEqual(0.8 * SIZE + 0.001);
    }
  });

  it("draws a Latin display face with Noto Sans KR behind it for Hangul, and a script's face first", () => {
    const style = { ...text().style, font: "bricolage-grotesque" as const, weight: 700 as const };
    const headline = (scene: Scene) => attrs(nodeSpecs(prepareScene(scene, measure), { photos: {}, logo: null }).find((node) => node.id === "headline"));
    const korean = headline({ ratio: "1:1", background: "#ffffff", language: "ko", layers: [text({ text: "봄맞이 세일", style })] });
    expect(korean).toMatchObject({ fontFamily: '"Bricolage Grotesque Variable", "Noto Sans KR", sans-serif', fontStyle: "700" });
    const japanese = headline({ ratio: "1:1", background: "#ffffff", language: "ja", layers: [text({ text: "期間限定セール", style })] });
    expect(japanese.fontFamily).toBe('"Noto Sans JP", "Bricolage Grotesque Variable", "Noto Sans KR", sans-serif');
  });

  it("rounds and turns a photo", () => {
    const image = { width: 400, height: 200 } as ImageBitmap;
    const photo: ImageLayer = {
      id: "photo",
      type: "image",
      x: 0,
      y: 0,
      width: 0.5,
      height: 0.5,
      assetId: "p",
      style: { fit: "cover", focus: { x: 0.5, y: 0.5 }, radius: 0.5, rotation: 4 },
    };
    const spec = attrs(drawn([photo], { p: image }).photo);
    expect(spec).toMatchObject({ cornerRadius: 135, rotation: 4, x: 135, y: 135, offsetX: 135, offsetY: 135, width: 270, height: 270 });
    expect(spec.crop).toEqual({ x: 100, y: 0, width: 200, height: 200 });
  });
});
