/**
 * Rough widths for short bold labels, so a button can grow with its words
 * instead of truncating them. Templates are built without a canvas, so this
 * guesses from the characters and leans wide: the fitter still shrinks the
 * text if the guess comes up short, but only down to its minimum size.
 */

const WIDE = /[ᄀ-ᇿ　-鿿가-힯豈-﫿＀-￯]/;
const NARROW = /[\s.,:;'!|ilIjtf()[\]-]/;
const UPPER = /[A-Z0-9%&@#$?WMm]/;

/** About how many ems a bold label takes: Hangul and CJK are square, Latin is narrower. */
export function labelEms(value: string): number {
  let ems = 0;
  for (const char of value.trim()) {
    if (WIDE.test(char)) ems += 1;
    else if (NARROW.test(char)) ems += 0.32;
    else if (UPPER.test(char)) ems += 0.72;
    else ems += 0.6;
  }
  return ems;
}

/**
 * The width a pill needs for `value` at `size` (a fraction of the canvas
 * width) plus `padding` in all, kept between the layout's `min` and `max`.
 */
export function labelWidth(value: string, size: number, padding: number, min: number, max: number): number {
  const wanted = labelEms(value) * size + padding;
  return Math.round(Math.min(max, Math.max(min, wanted)) * 1e5) / 1e5;
}
