import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const el = (x: number, y: number, width: number, height: number) => ({
  role: "product" as const,
  box: { x, y, width, height },
  lines: 1,
  textColor: null,
  fill: null,
  align: "center" as const,
  bold: false,
  uppercase: false,
  shape: null,
});

describe("toFractions", () => {
  it("keeps fractions as they are", async () => {
    const { toFractions } = await import("@/lib/ai/post-image");
    const out = toFractions({ elements: [el(0.1, 0.2, 0.3, 0.4)] }, { width: 1024, height: 1024 });
    expect(out.elements[0]!.box).toEqual({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
  });

  it("reads the 0–1000 grid", async () => {
    const { toFractions } = await import("@/lib/ai/post-image");
    const out = toFractions({ elements: [el(314, 175, 343, 711)] }, { width: 1344, height: 704 });
    expect(out.elements[0]!.box.x).toBeCloseTo(0.314);
    expect(out.elements[0]!.box.height).toBeCloseTo(0.711);
  });

  it("reads pixels when a box reaches past 1000", async () => {
    const { toFractions } = await import("@/lib/ai/post-image");
    const out = toFractions({ elements: [el(672, 100, 600, 300)] }, { width: 1344, height: 704 });
    expect(out.elements[0]!.box.x).toBeCloseTo(0.5);
    expect(out.elements[0]!.box.width).toBeCloseTo(600 / 1344);
    expect(out.elements[0]!.box.y).toBeCloseTo(0.1);
  });

  it("never leaves the image", async () => {
    const { toFractions } = await import("@/lib/ai/post-image");
    const out = toFractions({ elements: [el(900, 900, 400, 400)] }, { width: 1000, height: 1000 });
    const { x, y, width, height } = out.elements[0]!.box;
    expect(x + width).toBeLessThanOrEqual(1.0001);
    expect(y + height).toBeLessThanOrEqual(1.0001);
  });
});
