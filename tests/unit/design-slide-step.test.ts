import { describe, expect, it } from "vitest";
import { clampSlide, slideForKey, stepSlide } from "@/lib/design/slide-step";

describe("slide steps", () => {
  it("moves one slide at a time and stops at the ends", () => {
    expect(stepSlide(0, 1, 5)).toBe(1);
    expect(stepSlide(4, 1, 5)).toBe(4);
    expect(stepSlide(0, -1, 5)).toBe(0);
    expect(stepSlide(3, -1, 5)).toBe(2);
  });

  it("shows the nearest slide when the post has fewer than it had", () => {
    expect(clampSlide(7, 3)).toBe(2);
    expect(clampSlide(-2, 3)).toBe(0);
    expect(clampSlide(Number.NaN, 3)).toBe(0);
    expect(clampSlide(2, 0)).toBe(0);
  });

  it("moves with the left and right arrow keys only, and only on a carousel", () => {
    expect(slideForKey("ArrowRight", 1, 5)).toBe(2);
    expect(slideForKey("ArrowLeft", 1, 5)).toBe(0);
    expect(slideForKey("ArrowRight", 4, 5)).toBe(4);
    expect(slideForKey("ArrowUp", 1, 5)).toBeNull();
    expect(slideForKey("Enter", 1, 5)).toBeNull();
    expect(slideForKey("ArrowRight", 0, 1)).toBeNull();
  });
});
