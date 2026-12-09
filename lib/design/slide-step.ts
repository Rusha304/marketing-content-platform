/** A slide number kept within a post's frames: a stale one (the post lost slides) shows the nearest. */
export function clampSlide(slide: number, count: number): number {
  return Math.min(Math.max(0, Math.trunc(slide) || 0), Math.max(0, count - 1));
}

/** The slide one step back (-1) or on (+1), stopping at the first and the last. */
export function stepSlide(slide: number, step: number, count: number): number {
  return clampSlide(clampSlide(slide, count) + step, count);
}

/** The slide an arrow key moves to, or null for a key that does not move slides. */
export function slideForKey(key: string, slide: number, count: number): number | null {
  if (count < 2) return null;
  if (key === "ArrowLeft") return stepSlide(slide, -1, count);
  if (key === "ArrowRight") return stepSlide(slide, 1, count);
  return null;
}
