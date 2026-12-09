import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { toFractions, toAnswer, mockPostReading } = await import("@/lib/ai/post-image");
const { fitProblem, frameFromReading } = await import("@/lib/design/ai-post");

const el = (left: number, top: number, right: number, bottom: number, role: "product" | "headline" = "product") => ({
  role,
  box: { left, top, right, bottom },
  lines: 1,
  textColor: null,
  fill: null,
  align: "center" as const,
  bold: false,
  uppercase: false,
  shape: null,
});
const SQUARE = { width: 1024, height: 1024 };
const WIDE = { width: 1344, height: 704 };

describe("reading the boxes the model gives", () => {
  it("reads edges on the 0–1000 grid", () => {
    const box = toFractions({ elements: [el(314, 175, 657, 886)] }, WIDE).elements[0]!.box;
    expect(box.x).toBeCloseTo(0.314);
    expect(box.width).toBeCloseTo(0.343);
    expect(box.y).toBeCloseTo(0.175);
    expect(box.height).toBeCloseTo(0.711);
  });

  it("keeps fractions as they are", () => {
    const box = toFractions({ elements: [el(0.1, 0.2, 0.4, 0.6)] }, SQUARE).elements[0]!.box;
    expect(box).toEqual({ x: 0.1, y: 0.2, width: expect.closeTo(0.3) as number, height: expect.closeTo(0.4) as number });
  });

  it("reads pixels when an edge reaches well past 1000", () => {
    const box = toFractions({ elements: [el(672, 100, 1272, 400)] }, WIDE).elements[0]!.box;
    expect(box.x).toBeCloseTo(0.5);
    expect(box.width).toBeCloseTo(600 / 1344);
    expect(box.y).toBeCloseTo(100 / 704);
  });

  it("reads an edge smaller than its start as a size, box by box", () => {
    const [sized, edged] = toFractions({ elements: [el(600, 100, 200, 300), el(100, 100, 300, 300, "headline")] }, SQUARE).elements;
    expect(sized!.box.x).toBeCloseTo(0.6);
    expect(sized!.box.width).toBeCloseTo(0.2);
    expect(edged!.box.width).toBeCloseTo(0.2);
  });

  it("keeps a box that spills past the edge on the image, without stretching the others", () => {
    const [spill, other] = toFractions({ elements: [el(105, 196, 825, 1060), el(48, 48, 533, 272, "headline")] }, SQUARE).elements;
    expect(spill!.box.y + spill!.box.height).toBeLessThanOrEqual(1 + 1e-9);
    expect(other!.box.y).toBeCloseTo(0.048);
    expect(other!.box.height).toBeCloseTo(0.224);
  });

  it("turns the offline reading into the model's answer and back", () => {
    const reading = mockPostReading("1:1", { subline: true, button: true, badge: true, logo: true, product: true });
    const back = toFractions(toAnswer(reading), SQUARE);
    back.elements.forEach((element, index) => {
      const box = reading.elements[index]!.box;
      expect(element.box.x).toBeCloseTo(box.x, 2);
      expect(element.box.width).toBeCloseTo(box.width, 2);
    });
  });
});

/**
 * Every reading of a finished post from two live runs (Azure FLUX.2-pro, a pajama set at 30% off): the
 * model's boxes, then given as a position and a size that was sometimes the far edge. Each must now be
 * rebuilt at every size with the post's words, where before every one was refused.
 */
describe("real readings from live runs", () => {
  type Old = { t: string; elements: { role: string; box: { x: number; y: number; width: number; height: number } }[] };
  const runs = JSON.parse(readFileSync(new URL("../fixtures/ai-post/live-readings.json", import.meta.url), "utf8")) as Old[];
  const SIZES = { "1:1": SQUARE, "4:5": { width: 1024, height: 1280 }, "1.91:1": WIDE } as const;
  const content = { headline: "Cozy level: maximum.", subhead: "All pajama sets, 30% off", body: "", cta: "Come see", badge: "Dec 1 – Dec 25, 2026", photo: "5b0f4c1e-2a6d-4f3b-9c8e-1d2e3f4a5b6c" };
  const needs = { subline: true, button: true, badge: true, logo: true, product: true };
  const edge = (start: number, size: number) => (start + size > 1020 && size > start ? size : start + size);
  const designs = runs.filter((run) => run.elements.some((element) => element.role === "headline"));

  it("are all there", () => expect(designs.length).toBeGreaterThanOrEqual(8));

  for (const run of designs) {
    for (const [ratio, size] of Object.entries(SIZES)) {
      it(`${run.t} rebuilds at ${ratio}`, () => {
        const answer = { elements: run.elements.map((e) => ({ ...e, box: { left: e.box.x, top: e.box.y, right: edge(e.box.x, e.box.width), bottom: edge(e.box.y, e.box.height) } })) };
        const read = frameFromReading(toFractions(answer as never, size), size, ratio as never, "00000000-0000-4000-8000-000000000000", needs);
        if ("reason" in read) throw new Error(read.reason);
        expect(fitProblem(read.frame, ratio as never, content as never, true)).toBeNull();
      });
    }
  }
});
