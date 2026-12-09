/**
 * Fits text into a box: wraps it, shrinks it down to a minimum size, then
 * truncates it with an ellipsis (except text that must stay whole, such as a
 * button's label, which shrinks a little further and wraps instead, and is
 * reported when even that is not enough). The thumbnail, the editor and the
 * export all draw exactly the lines this returns, so the wrapping is done
 * here rather than by the canvas library. Pure: widths come from the
 * `measure` passed in.
 */

export interface FitFont {
  family: string;
  weight: number;
  /** In px. */
  size: number;
}

/** The width of `text` in px, drawn in `font`. */
export type Measure = (text: string, font: FitFont) => number;

export interface FitStyle {
  family: string;
  weight: number;
  /** The size to start from, in px. */
  size: number;
  /** Shrinking stops here, in px; the text is truncated if it still does not fit. */
  minSize: number;
  /** A multiple of the size. */
  lineHeight: number;
  maxLines?: number;
  /** Extra space after each character, as a multiple of the size (so it shrinks with the text). */
  letterSpacing?: number;
  /** An outline drawn round the letters, this thick as a multiple of the size; half of it lies outside them. */
  outline?: number;
  /**
   * Never cut short (a button's label): when the text does not fit at
   * `minSize` it keeps shrinking, down to `WHOLE_FLOOR` of it, then takes a
   * second line if the box is tall enough. Smaller than that it could not be
   * read, so it stops there, whole, and is reported (`overflow`) rather than
   * ever end in "…".
   */
  whole?: boolean;
}

export interface FitResult {
  /** The font size the lines were fitted at, in px. */
  size: number;
  lines: string[];
  /** True when text was cut off; the last line then ends with "…". */
  truncated: boolean;
  /** True when text that must stay whole was drawn below its minimum size to fit. */
  shrunk: boolean;
  /**
   * True when text that must stay whole did not fit even at its floor
   * (`WHOLE_FLOOR` of its minimum size): it is drawn whole at the floor, on as
   * many lines as it takes, and may run past its box. Someone has to shorten it.
   */
  overflow: boolean;
  lineHeightPx: number;
  /** lines.length × lineHeightPx. */
  height: number;
}

export const ELLIPSIS = "…";

// Canvas widths are floats; a hair over the box is still a fit.
const EPSILON = 0.001;
// Box edges are stored as fractions of the canvas, rounded to 1e-5 (lib/design/layout/engine.ts
// toFractions): a box measured to hold N lines can come back up to ~0.02 px short at 1920 px, which
// must not cost its last line.
const HEIGHT_SLACK = 0.05;
// Each step shrinks by 4%, but at least 1 px.
const SHRINK = 0.04;
/** How far below its minimum size text that must stay whole may shrink; any smaller would not be read. */
export const WHOLE_FLOOR = 0.6;

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The text's user-perceived characters. A Devanagari consonant joined to the
 * next by a virama ("क्ष", "स्त्री") is one cluster even where a runtime's
 * segmenter predates Unicode's conjunct rule, so a line never breaks inside it.
 */
function graphemes(text: string): string[] {
  const parts: string[] = [];
  for (const { segment } of graphemeSegmenter.segment(text)) {
    const previous = parts.at(-1);
    if (previous !== undefined && /\u094D[\u200C\u200D]?$/.test(previous) && /^[\u0915-\u0939\u0958-\u095F]/.test(segment)) {
      parts[parts.length - 1] = previous + segment;
    } else parts.push(segment);
  }
  return parts;
}

// Japanese and Chinese may break between any two characters. Script
// extensions also catch marks such as ー and 々 that are "Common" by script.
// Hangul is left out on purpose: Korean wraps only at spaces.
const CJK = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;

/**
 * Never starts a line: closing punctuation, and as Japanese strict line
 * breaking asks (CSS line-break: strict), small kana, the long vowel mark
 * and iteration marks; the Hindi full stops (danda) too.
 */
const CLOSING = new Set([
  ..."。、，．！？）」』】〕〉》｝］：；々ゝゞヽヾ…‥,.!?)]}:;",
  ..."ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿーｰ",
  ..."”’»％‰℃°।॥",
  // Wave dashes, hyphens and middle dots (4月1日〜4月30日, ヨガ・ピラティス), and doubled marks.
  ..."〜～゠‐–・･‼⁇⁈⁉",
]);
/** Never ends a line. */
const OPENING = new Set([..."（「『【〔〈《｛［([{“‘«"]);

// Runs of white space other than newlines (and the no-break spaces) become one space.
const SPACES = /[^\S\n   ]+/g;

/** The text's paragraphs with spaces collapsed; none when there is nothing to draw. */
function paragraphs(text: string): string[] {
  const trimmed = text.replace(/\r\n?/g, "\n").trim();
  if (!trimmed) return [];
  return trimmed.split("\n").map((paragraph) => paragraph.replace(SPACES, " ").trim());
}

function canBreakBetween(before: string, after: string): boolean {
  // A space stays at the end of the unit before it and is trimmed at a line end.
  if (after === " " || CLOSING.has(after) || OPENING.has(before)) return false;
  if (before === " ") return true;
  return CJK.test(before) || CJK.test(after);
}

/** Splits a paragraph into pieces that are kept whole on a line where they fit. */
function units(paragraph: string): string[] {
  const parts = graphemes(paragraph);
  const out: string[] = [];
  let current = "";
  let previous = "";
  for (const part of parts) {
    if (current && canBreakBetween(previous, part)) {
      out.push(current);
      current = "";
    }
    current += part;
    previous = part;
  }
  if (current) out.push(current);
  return out;
}

type Fits = (line: string) => boolean;

/** Breaks a unit wider than the line between graphemes. The last piece may keep a trailing space. */
function splitUnit(unit: string, fits: Fits): string[] {
  const lines: string[] = [];
  let current: string[] = [];
  for (const part of graphemes(unit)) {
    if (current.length > 0 && !fits((current.join("") + part).trimEnd())) {
      while (current.at(-1) === " ") current.pop();
      // Rather than start a line with closing punctuation, carry the
      // character before it down too.
      let carried: string[] = [];
      const last = current.at(-1);
      if (CLOSING.has(part) && current.length > 1 && last !== undefined && fits(last + part)) {
        carried = current.splice(-1);
      }
      if (current.length > 0) lines.push(current.join(""));
      current = carried;
    }
    if (current.length === 0 && part === " ") continue;
    current.push(part);
  }
  if (current.length > 0) lines.push(current.join(""));
  return lines;
}

interface Wrapped {
  lines: string[];
  /** True when a unit had to be broken between graphemes. */
  split: boolean;
}

function wrapParagraph(paragraph: string, fits: Fits): Wrapped {
  const lines: string[] = [];
  let line = "";
  let split = false;
  for (const unit of units(paragraph)) {
    const candidate = line + unit;
    if (fits(candidate.trimEnd())) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line.trimEnd());
    if (fits(unit.trimEnd())) {
      line = unit;
      continue;
    }
    split = true;
    const pieces = splitUnit(unit, fits);
    line = pieces.pop() ?? "";
    lines.push(...pieces);
  }
  lines.push(line.trimEnd());
  return { lines, split };
}

function wrap(text: string, fits: Fits): Wrapped {
  const lines: string[] = [];
  let split = false;
  for (const paragraph of paragraphs(text)) {
    const wrapped = wrapParagraph(paragraph, fits);
    lines.push(...wrapped.lines);
    split ||= wrapped.split;
  }
  return { lines, split };
}

/**
 * The width a line takes when drawn. With letter spacing, Konva draws one
 * character at a time, each measured on its own, and aligns the line as if
 * every character (the last too) were followed by the spacing; the wider of
 * that and the whole line's width is taken, so neither the drawn letters nor
 * the alignment ever pass the box. An outline adds half its thickness on each
 * side. Fitting, scrims and the renderer all use this, so they agree.
 */
export function measureLine(line: string, font: FitFont, measure: Measure, extra: { letterSpacingPx?: number; outlinePx?: number } = {}): number {
  if (!line) return 0;
  const spacing = extra.letterSpacingPx ?? 0;
  let width = measure(line, font);
  if (spacing) {
    // Konva splits a line with Intl.Segmenter, without the conjunct rule `graphemes` adds.
    const parts = Array.from(graphemeSegmenter.segment(line), ({ segment }) => segment);
    const apart = parts.reduce((sum, part) => sum + measure(part, font), 0);
    width = Math.max(width, apart) + spacing * parts.length;
  }
  return width + Math.max(0, extra.outlinePx ?? 0);
}

function lineWidth(font: FitFont, measure: Measure, extra: { letterSpacingPx?: number; outlinePx?: number }): (line: string) => number {
  return (line) => measureLine(line, font, measure, extra);
}

/**
 * Wraps text to a width: at spaces, between Japanese and Chinese characters,
 * and inside a word only when the word is wider than the line. Korean wraps
 * only at spaces. Explicit newlines are kept.
 */
export function breakLines(text: string, width: number, font: FitFont, measure: Measure): string[] {
  if (!(width > 0)) return [];
  const widthOf = lineWidth(font, measure, {});
  return wrap(text, (line) => widthOf(line) <= width + EPSILON).lines;
}

/** Ends a line with "…", dropping characters until it fits; null when even "…" alone does not. */
function withEllipsis(line: string, fits: Fits): string | null {
  const parts = graphemes(line);
  for (;;) {
    const candidate = parts.join("").trimEnd() + ELLIPSIS;
    if (fits(candidate)) return candidate;
    if (parts.length === 0) return null;
    parts.pop();
  }
}

type WholeFit = Pick<FitResult, "shrunk" | "overflow">;
const FITTED: WholeFit = { shrunk: false, overflow: false };

function result(size: number, lineHeight: number, lines: string[], truncated: boolean, whole: WholeFit = FITTED): FitResult {
  const lineHeightPx = size * lineHeight;
  return { size, lines, truncated, ...whole, lineHeightPx, height: lines.length * lineHeightPx };
}

/**
 * Shrinks text from `style.size` until it fits the box (every line within the
 * width, all lines within the height and `maxLines`), never below
 * `style.minSize`. A word is broken between characters only at the minimum
 * size. If the text still does not fit, as many lines as fit are kept and the
 * last ends with "…".
 */
export function fitText(
  text: string,
  box: { width: number; height: number },
  style: FitStyle,
  measure: Measure,
): FitResult {
  const lineHeight = style.lineHeight > 0 ? style.lineHeight : 1;
  const startSize = Number.isFinite(style.size) && style.size > 0 ? style.size : 0;
  // At least 1 px, so the shrinking loop always ends.
  const minSize = Math.min(Number.isFinite(style.minSize) ? Math.max(style.minSize, 1) : 1, startSize);
  if (paragraphs(text).length === 0) return result(startSize, lineHeight, [], false);
  if (!(minSize > 0 && box.width > 0 && box.height > 0)) return result(minSize, lineHeight, [], true);

  const maxLines = style.maxLines ?? Number.POSITIVE_INFINITY;
  const layoutAt = (size: number) => {
    const widthOf = lineWidth({ family: style.family, weight: style.weight, size }, measure, {
      letterSpacingPx: (style.letterSpacing ?? 0) * size,
      outlinePx: (style.outline ?? 0) * size,
    });
    const fits: Fits = (line) => widthOf(line) <= box.width + EPSILON;
    return { fits, wrapped: wrap(text, fits) };
  };
  /** The lines at `size` if they fit the box in at most `most` lines; a word may be split only when `split` allows. */
  const fitAt = (size: number, most: number, split: boolean): string[] | null => {
    const { fits, wrapped } = layoutAt(size);
    const { lines } = wrapped;
    const ok =
      (split || !wrapped.split) && lines.length <= most && lines.length * size * lineHeight <= box.height + HEIGHT_SLACK && lines.every(fits);
    return ok ? lines : null;
  };

  for (let size = startSize; ; size = Math.max(minSize, size - Math.max(1, size * SHRINK))) {
    const atMin = size <= minSize;
    const lines = fitAt(size, maxLines, atMin);
    if (lines) return result(size, lineHeight, lines, false);
    if (atMin) {
      if (style.whole) return fitWhole(fitAt, (at) => layoutAt(at).wrapped.lines, minSize, maxLines, lineHeight);
      const { fits, wrapped } = layoutAt(size);
      return truncate(wrapped.lines, fits, Math.min(maxLines, Math.floor((box.height + HEIGHT_SLACK) / (size * lineHeight))), size, lineHeight);
    }
  }
}

/** Sizes from `from` down to `to`, 4% (at least half a pixel) a step, ending exactly on `to`. */
function* shrinking(from: number, to: number): Generator<number> {
  for (let size = from; ; size = Math.max(to, size - Math.max(0.5, size * SHRINK))) {
    yield size;
    if (size <= to) return;
  }
}

/**
 * Text that must stay whole and did not fit at its minimum size: smaller on
 * as many lines as it was allowed, down to `WHOLE_FLOOR` of the minimum;
 * then on a second line, from the minimum size down. If it still does not
 * fit, it is drawn at the floor on as many lines as it takes and reported,
 * rather than shrunk until nobody can read it. It is never cut short.
 */
function fitWhole(
  fitAt: (size: number, most: number, split: boolean) => string[] | null,
  linesAt: (size: number) => string[],
  minSize: number,
  maxLines: number,
  lineHeight: number,
): FitResult {
  const floor = Math.max(1, minSize * WHOLE_FLOOR);
  const lines = Math.max(maxLines, 1);
  const whole = (size: number, fitted: string[]) => result(size, lineHeight, fitted, false, { shrunk: size < minSize - EPSILON, overflow: false });
  for (const size of shrinking(minSize, floor)) {
    const fitted = fitAt(size, lines, size <= floor);
    if (fitted) return whole(size, fitted);
  }
  const wider = Math.max(lines, 2);
  if (wider > lines) {
    for (const size of shrinking(minSize, floor)) {
      const fitted = fitAt(size, wider, size <= floor);
      if (fitted) return whole(size, fitted);
    }
  }
  return result(floor, lineHeight, linesAt(floor), false, { shrunk: floor < minSize - EPSILON, overflow: true });
}

function truncate(lines: string[], fits: Fits, maxCount: number, size: number, lineHeight: number): FitResult {
  let kept = lines.slice(0, Math.max(0, maxCount));
  // A single character wider than the box can leave a line too wide; cut there.
  const tooWide = kept.findIndex((line) => !fits(line));
  if (tooWide >= 0) kept = kept.slice(0, tooWide + 1);
  while (kept.length > 0) {
    const last = withEllipsis(kept[kept.length - 1] ?? "", fits);
    if (last !== null) {
      kept[kept.length - 1] = last;
      break;
    }
    kept.pop();
  }
  return result(size, lineHeight, kept, true);
}
