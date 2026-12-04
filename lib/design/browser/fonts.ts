import { fontStack, fontWeight, type FontKey } from "@/lib/design/fonts";
import { drawnText } from "@/lib/design/render";
import type { Scene } from "@/lib/design/scene";
import { ELLIPSIS } from "@/lib/design/fit";

/** The family string the canvas renderer draws a kit font with. */
export function fontFamilyFor(key: FontKey): string {
  return fontStack(key);
}

/**
 * Loads the font faces a scene's text needs before it is measured or drawn.
 * The kit fonts are split by unicode range, and a canvas does not fetch a
 * face by itself, so each text is loaded for the characters it uses (plus
 * the ellipsis that truncation may add). Resolves after `timeoutMs` anyway,
 * so a slow font never blocks drawing.
 */
export async function loadSceneFonts(scene: Scene, timeoutMs = 4000): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  const requests = new Map<string, { font: string; text: string }>();
  for (const layer of scene.layers) {
    if (layer.type !== "text" || !layer.text.trim()) continue;
    const { font: key, weight } = layer.style;
    const font = `${fontWeight(key, weight, layer.text, scene.language)} 32px ${fontStack(key, layer.text, scene.language)}`;
    // The characters drawn (capitals, for an uppercase style) are the ones whose slices are needed.
    const text = drawnText(layer, scene.language) + ELLIPSIS;
    requests.set(`${font}\u0000${text}`, { font, text });
  }
  if (requests.size === 0) return;

  const loads = Promise.allSettled([...requests.values()].map(({ font, text }) => document.fonts.load(font, text)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([loads, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
