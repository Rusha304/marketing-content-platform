import type { Measure } from "@/lib/design/fit";

/**
 * Measures text with a 2D canvas, the same engine that draws it. One context
 * and one cache are shared by every caller; nothing touches the DOM until the
 * first measurement, so importing this on the server is safe.
 */

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// Bounded so a long editing session does not grow it forever.
const MAX_ENTRIES = 5000;

const widths = new Map<string, number>();
let context: Context2D | null = null;
let contextFont = "";

function createContext(): Context2D {
  if (typeof OffscreenCanvas !== "undefined") {
    const offscreen = new OffscreenCanvas(1, 1).getContext("2d");
    if (offscreen) return offscreen;
  }
  if (typeof document !== "undefined") {
    const onPage = document.createElement("canvas").getContext("2d");
    if (onPage) return onPage;
  }
  throw new Error("Measuring text needs a browser canvas.");
}

function getContext(): Context2D {
  if (context) return context;
  context = createContext();
  // Widths taken before a font face arrived are those of the fallback font.
  if (typeof document !== "undefined" && document.fonts) {
    document.fonts.addEventListener("loadingdone", () => widths.clear());
  }
  return context;
}

/** `family` is a CSS font-family list, as `fontStack` gives. */
export function canvasMeasure(): Measure {
  return (text, font) => {
    const css = `${font.weight} ${font.size}px ${font.family}`;
    const key = `${css}\u0000${text}`;
    const cached = widths.get(key);
    if (cached !== undefined) return cached;
    const ctx = getContext();
    // Setting the font is slow in some browsers; skip it when unchanged.
    if (contextFont !== css) {
      ctx.font = css;
      contextFont = css;
    }
    const width = ctx.measureText(text).width;
    if (widths.size >= MAX_ENTRIES) widths.clear();
    widths.set(key, width);
    return width;
  };
}
