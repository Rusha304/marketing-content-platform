/**
 * oklch() colours as #rrggbb, for checking theme contrast in tests and for
 * drawing chart colours where a CSS variable cannot be used (canvas, exports).
 * Björn Ottosson's OKLab matrices; out-of-gamut channels are clipped.
 */

export interface Oklch {
  l: number;
  c: number;
  h: number;
  alpha: number;
}

/** Reads `oklch(L C H)` or `oklch(L C H / A%)`; L and alpha may be numbers or percentages. */
export function parseOklch(value: string): Oklch | null {
  const match = /^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(value.trim());
  if (!match) return null;
  const amount = (raw: string) => (raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw));
  return { l: amount(match[1]!), c: Number(match[2]), h: Number(match[3]), alpha: match[4] ? amount(match[4]) : 1 };
}

function encode(linear: number): number {
  const v = Math.min(1, Math.max(0, linear));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

/** The colour as #rrggbb (alpha ignored). */
export function oklchToHex({ l, c, h }: Oklch): string {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return `#${rgb.map((channel) => Math.round(encode(channel) * 255).toString(16).padStart(2, "0")).join("")}`;
}
