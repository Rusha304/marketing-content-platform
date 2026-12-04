import { describe, expect, it } from "vitest";
import { averagePixels } from "@/lib/design/browser/image-tone";
import { contrastRatio } from "@/lib/design/color";
import { backdropColor, blendOver, scrimFor, withScrims, type SampleImage } from "@/lib/design/contrast";
import type { ImageLayer, Layer, Scene, ShapeLayer, TextLayer } from "@/lib/design/scene";

const text = (overrides: Partial<TextLayer> = {}): TextLayer => ({
  id: "headline",
  type: "text",
  x: 0.1,
  y: 0.4,
  width: 0.8,
  height: 0.2,
  text: "Spring sale",
  style: {
    font: "noto-sans-kr",
    weight: 700,
    size: 0.08,
    minSize: 0.05,
    color: "#ffffff",
    align: "left",
    verticalAlign: "top",
    lineHeight: 1.2,
  },
  ...overrides,
});

const shape = (overrides: Partial<ShapeLayer> & { fill?: string; opacity?: number } = {}): ShapeLayer => {
  const { fill = "#000000", opacity = 1, ...rest } = overrides;
  return { id: "panel", type: "shape", x: 0, y: 0, width: 1, height: 1, style: { fill, radius: 0, opacity }, ...rest };
};

const photo = (overrides: Partial<ImageLayer> = {}): ImageLayer => ({
  id: "photo",
  type: "image",
  slot: "photo",
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  assetId: "a5f6e3a2-1b9c-4d2e-8f00-123456789abc",
  style: { fit: "cover", focus: { x: 0.5, y: 0.5 } },
  ...overrides,
});

const scene = (layers: Layer[], background = "#ffffff", ratio: Scene["ratio"] = "1:1"): Scene => ({ ratio, background, layers });

describe("the colour behind text", () => {
  it("is the background when nothing is below", () => {
    expect(backdropColor(scene([text()], "#123456"), 0)).toBe("#123456");
  });

  it("is an opaque shape that covers the text", () => {
    expect(backdropColor(scene([shape({ fill: "#0f766e" }), text()]), 1)).toBe("#0f766e");
  });

  it("ignores a shape that covers too little of the text", () => {
    // Covers the centre but not the right-hand part of the middle 80%.
    const half = shape({ fill: "#000000", x: 0, y: 0, width: 0.6, height: 1 });
    expect(backdropColor(scene([half, text()], "#eeeeee"), 1)).toBe("#eeeeee");
    expect(backdropColor(scene([shape({ opacity: 0 }), text()], "#eeeeee"), 1)).toBe("#eeeeee");
  });

  it("mixes a translucent shape with what is under it", () => {
    expect(backdropColor(scene([shape({ fill: "#000000", opacity: 0.5 }), text()], "#ffffff"), 1)).toBe("#808080");
    const layers = [shape({ id: "base", fill: "#ff0000" }), shape({ id: "veil", fill: "#0000ff", opacity: 0.25 }), text()];
    expect(backdropColor(scene(layers), 2)).toBe(blendOver("#0000ff", 0.25, "#ff0000"));
  });

  it("asks the sampler for an image under the text's centre", () => {
    const calls: [string, number][] = [];
    const sample: SampleImage = (layer, area) => {
      calls.push([layer.id, area.width]);
      return "#336699";
    };
    expect(backdropColor(scene([photo(), text()]), 1, sample)).toBe("#336699");
    expect(calls).toEqual([["photo", 0.8]]);
    const veiled = scene([photo(), shape({ fill: "#000000", opacity: 0.5 }), text()]);
    expect(backdropColor(veiled, 2, sample)).toBe(blendOver("#000000", 0.5, "#336699"));
  });

  it("is unknown for an image it cannot sample", () => {
    expect(backdropColor(scene([photo(), text()]), 1)).toBeNull();
    expect(backdropColor(scene([photo(), text()]), 1, () => null)).toBeNull();
    expect(backdropColor(scene([photo(), shape({ opacity: 0.4 }), text()]), 2)).toBeNull();
  });

  it("looks through an image layer with no photo, which draws nothing", () => {
    expect(backdropColor(scene([photo({ assetId: null }), text()], "#fafafa"), 1, () => "#000000")).toBe("#fafafa");
  });

  it("skips an image that is not under the text's centre", () => {
    const corner = photo({ x: 0, y: 0, width: 0.3, height: 0.3 });
    expect(backdropColor(scene([corner, text()], "#fafafa"), 1)).toBe("#fafafa");
  });

  it("stops at the first layer that counts, from the top", () => {
    expect(backdropColor(scene([photo(), shape({ fill: "#111111" }), text()]), 2)).toBe("#111111");
  });
});

describe("scrims", () => {
  it("are not needed when the text already reads", () => {
    expect(scrimFor("#ffffff", "#000000")).toBeNull();
    expect(scrimFor("#111827", "#ffffff")).toBeNull();
  });

  it("are black behind light text, at the lightest step that reaches 4.5", () => {
    const backdrop = "#dddddd";
    const scrim = scrimFor("#ffffff", backdrop);
    expect(scrim?.fill).toBe("#000000");
    const opacity = scrim?.opacity ?? 0;
    expect(Math.round(opacity * 100) % 5).toBe(0);
    expect(contrastRatio("#ffffff", blendOver("#000000", opacity, backdrop))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#ffffff", blendOver("#000000", opacity - 0.05, backdrop))).toBeLessThan(4.5);
  });

  it("are white behind dark text", () => {
    const backdrop = "#333333";
    const scrim = scrimFor("#111111", backdrop);
    expect(scrim?.fill).toBe("#ffffff");
    const opacity = scrim?.opacity ?? 0;
    expect(contrastRatio("#111111", blendOver("#ffffff", opacity, backdrop))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#111111", blendOver("#ffffff", opacity - 0.05, backdrop))).toBeLessThan(4.5);
  });

  it("assume an unknown backdrop is the text's own colour", () => {
    const scrim = scrimFor("#ffffff", null);
    expect(scrim).toEqual(scrimFor("#ffffff", "#ffffff"));
    expect(contrastRatio("#ffffff", blendOver("#000000", scrim?.opacity ?? 0, "#ffffff"))).toBeGreaterThanOrEqual(4.5);
    // Even text that already reads on white gets one when the backdrop is unknown.
    expect(scrimFor("#111827", null)?.fill).toBe("#ffffff");
  });

  it("stop at 0.85 when 4.5 is out of reach", () => {
    // Mid grey reaches at most 4.69 even on pure black, so 0.85 is not enough.
    expect(scrimFor("#777777", "#777777")).toEqual({ fill: "#000000", opacity: 0.85 });
  });
});

describe("adding scrims to a scene", () => {
  const sample: SampleImage = () => "#dddddd";
  const base = (): Scene =>
    scene([
      photo(),
      text({ id: "headline", x: 0.01, y: 0.3, width: 0.98, height: 0.2 }),
      shape({ id: "cta-button", x: 0.1, y: 0.8, width: 0.3, height: 0.1, fill: "#0f766e" }),
      text({ id: "cta", x: 0.1, y: 0.8, width: 0.3, height: 0.1 }),
      text({ id: "empty", text: "  " }),
    ]);

  it("puts a scrim right below the text that needs one", () => {
    const before = base();
    const after = withScrims(before, sample);
    expect(after.layers.map((layer) => layer.id)).toEqual(["photo", "scrim-headline", "headline", "cta-button", "cta", "empty"]);
    const scrim = after.layers[1];
    expect(scrim).toMatchObject({ type: "shape", scrimFor: "headline", style: { fill: "#000000", radius: 0.08 } });
  });

  it("pads the scrim by 2% of the canvas width and keeps it on the canvas", () => {
    const square = withScrims(base(), sample).layers[1];
    expect(square?.x).toBe(0);
    expect(square?.width).toBe(1);
    expect(square?.y).toBeCloseTo(0.28, 10);
    expect(square?.height).toBeCloseTo(0.24, 10);
    // On a 9:16 canvas, 2% of the width is 1.125% of the height.
    const tall = withScrims({ ...base(), ratio: "9:16" }, sample).layers[1];
    expect(tall?.y).toBeCloseTo(0.3 - 0.01125, 10);
    expect(tall?.height).toBeCloseTo(0.2 + 0.0225, 10);
  });

  it("leaves every other layer as it was", () => {
    const before = base();
    const snapshot = structuredClone(before);
    const after = withScrims(before, sample);
    for (const layer of before.layers) expect(after.layers).toContain(layer);
    expect(before).toEqual(snapshot);
    expect(after.background).toBe(before.background);
  });

  it("adds nothing more when run again", () => {
    const once = withScrims(base(), sample);
    const twice = withScrims(once, sample);
    expect(twice).toEqual(once);
    // A darker photo replaces the scrim rather than stacking a second one.
    const darker = withScrims(once, () => "#000000");
    expect(darker.layers.some((layer) => layer.type === "shape" && layer.scrimFor !== undefined)).toBe(false);
  });

  it("adds none when every text reads", () => {
    const plain = scene([text({ style: { ...text().style, color: "#111827" } })], "#ffffff");
    expect(withScrims(plain)).toEqual(plain);
  });
});

describe("the colour behind text, with styled shapes", () => {
  const style = (extra: Partial<ShapeLayer["style"]>): Partial<ShapeLayer> => ({ style: { fill: "#000000", radius: 0, opacity: 1, ...extra } });

  it("reads a gradient as the stop the text reads worst on", () => {
    const stops = [
      { at: 0, color: "#111111" },
      { at: 1, color: "#d4d4d4" },
    ];
    const layers = [shape(style({ fill: "#111111", gradient: { type: "linear", angle: 90, stops } })), text()];
    // White text: the light end is the worst, though `fill` names the dark one.
    expect(backdropColor(scene(layers), 1)).toBe("#d4d4d4");
    const dark = text({ style: { ...text().style, color: "#111111" } });
    expect(backdropColor(scene([layers[0]!, dark]), 1)).toBe("#111111");
  });

  it("mixes a see-through stop with what is under it", () => {
    const glow = shape(style({ fill: "#000000", gradient: { type: "radial", stops: [{ at: 0, color: "#000000" }, { at: 1, color: "#000000", opacity: 0 }] } }));
    // The fade to nothing shows the white background, which white text cannot be read on.
    expect(backdropColor(scene([glow, text()], "#ffffff"), 1)).toBe("#ffffff");
    expect(withScrims(scene([glow, text()], "#ffffff")).layers.some((layer) => layer.type === "shape" && layer.scrimFor === "headline")).toBe(true);
    // Over a photo whose tone is unknown, a see-through gradient is unknown too.
    expect(backdropColor(scene([photo(), glow, text()]), 2)).toBeNull();
  });

  it("never takes a pattern, ring or blob as the backdrop", () => {
    for (const kind of ["dots", "lines", "grid", "ring", "blob"] as const) {
      expect(backdropColor(scene([shape(style({ kind })), text()], "#123456"), 1)).toBe("#123456");
    }
  });

  it("takes a burst or ellipse only when its box covers the text", () => {
    for (const kind of ["burst", "ellipse"] as const) {
      expect(backdropColor(scene([shape(style({ kind, fill: "#0f766e" })), text()]), 1)).toBe("#0f766e");
      const small = shape({ ...style({ kind, fill: "#0f766e" }), x: 0.4, y: 0.4, width: 0.2, height: 0.2 });
      expect(backdropColor(scene([small, text()], "#eeeeee"), 1)).toBe("#eeeeee");
    }
  });
});

describe("averaging pixels", () => {
  it("weights by alpha and skips transparent pixels", () => {
    expect(averagePixels([255, 0, 0, 255, 0, 0, 255, 255])).toBe("#800080");
    expect(averagePixels([255, 255, 255, 255, 0, 0, 0, 0])).toBe("#ffffff");
    expect(averagePixels([10, 20, 30, 0])).toBeNull();
  });
});
