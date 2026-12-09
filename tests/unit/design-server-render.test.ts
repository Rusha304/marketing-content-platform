import { readFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { composeScene } from "@/lib/design/compose";
import { defaultDesign } from "@/lib/design/document";
import { BRAND_FONTS, fontStack } from "@/lib/design/fonts";
import type { DesignInputs, PostCopy } from "@/lib/design/inputs";
import { baseSize } from "@/lib/design/render";
import type { Ratio, Scene } from "@/lib/design/scene";
import { FONT_STYLESHEETS, sceneFonts } from "@/lib/design/server/fonts";
import { decodeImage, prepareOnServer, renderOnServer, type ServerImages } from "@/lib/design/server/render";

const PHOTO = "0b8f1e52-7c4d-4a1b-9e3f-2d6c8a7b5e41";

function inputs(post: Partial<PostCopy> = {}, hasLogo = false): DesignInputs {
  return {
    post: {
      format: "single",
      language: "en",
      headline: "Spring sale on every bike",
      caption: "Every bike is 20% off this week. Come in and ride one today!",
      cta: "Shop now",
      slides: [],
      assetId: null,
      ...post,
    },
    badge: "20% off",
    brand: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo },
    placeholder: (field) => `[${field}]`,
  };
}

/** A small two-colour PNG, as a photo or logo would arrive from storage. */
async function pngBytes(width: number, height: number): Promise<Uint8Array> {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1d4ed8";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(0, 0, width / 2, height);
  return new Uint8Array(await canvas.encode("png"));
}

/** Distinct colours among a grid of pixels: a blank image has one. */
async function colours(bytes: Buffer): Promise<{ width: number; height: number; distinct: number }> {
  const image = await loadImage(bytes);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  const seen = new Set<string>();
  for (let y = 0; y < image.height; y += 7) {
    for (let x = 0; x < image.width; x += 7) {
      const i = (y * image.width + x) * 4;
      // Rounded, so JPEG noise does not count as colour.
      seen.add(`${data[i]! >> 4},${data[i + 1]! >> 4},${data[i + 2]! >> 4}`);
    }
  }
  return { width: image.width, height: image.height, distinct: seen.size };
}

describe("drawing a post on the server", () => {
  it("draws every size at the review's pixel size, with something on it", async () => {
    const photo = await decodeImage(await pngBytes(800, 600));
    const images: ServerImages = { photos: { [PHOTO]: photo }, logo: await decodeImage(await pngBytes(300, 120)) };
    const doc = defaultDesign("announcement");
    for (const ratio of ["1:1", "4:5", "1.91:1", "9:16"] as Ratio[]) {
      const scene = composeScene(doc, inputs({ assetId: PHOTO }, true), 0, ratio);
      const bytes = await renderOnServer(scene, images, { pixelRatio: 1, quality: 0.82 });
      expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      const drawn = await colours(bytes);
      const size = baseSize(ratio);
      expect(drawn.width, ratio).toBe(Math.round(size.width));
      expect(drawn.height, ratio).toBe(Math.round(size.height));
      expect(drawn.distinct, ratio).toBeGreaterThan(4);
    }
  });

  it("draws at the export's size too", async () => {
    const scene = composeScene(defaultDesign("announcement"), inputs(), 0, "1:1");
    const drawn = await colours(await renderOnServer(scene, { photos: {}, logo: null }, { pixelRatio: 2 }));
    expect(drawn.width).toBe(1080);
    expect(drawn.distinct).toBeGreaterThan(2);
  });

  it("fits words in the brand fonts, not a fallback face", () => {
    const scene = composeScene(defaultDesign("announcement"), inputs(), 0, "1:1");
    const fonts = sceneFonts(scene);
    const text = scene.layers.find((layer) => layer.type === "text" && layer.slot === "headline");
    if (text?.type !== "text") throw new Error("no headline");
    const stack = fontStack(text.style.font, text.text, scene.language);
    const list = fonts(stack, text.style.weight);
    expect(list).toMatch(/^"Aurelle Face \d+"/);
    const ctx = createCanvas(1, 1).getContext("2d");
    ctx.font = `${text.style.weight} 40px ${list}`;
    const brand = ctx.measureText(text.text).width;
    ctx.font = `${text.style.weight} 40px "No Such Font"`;
    expect(Math.abs(brand - ctx.measureText(text.text).width)).toBeGreaterThan(1);
  });

  it("covers Korean, Japanese and Hindi words with the app's own font files", async () => {
    const posts: Partial<PostCopy>[] = [
      { language: "ko", headline: "봄맞이 자전거 할인", caption: "이번 주 모든 자전거 20% 할인.", cta: "지금 구매" },
      { language: "ja", headline: "春の自転車セール", caption: "今週はすべての自転車が20%オフ。", cta: "今すぐ購入" },
      { language: "hi", headline: "वसंत साइकिल सेल", caption: "इस सप्ताह हर साइकिल पर 20% छूट।", cta: "अभी खरीदें" },
    ];
    for (const post of posts) {
      const scene: Scene = composeScene(defaultDesign("announcement"), inputs(post), 0, "4:5");
      // Throws if any character has no face among the registered slices.
      const { prepared } = prepareOnServer(scene, { photos: {}, logo: null });
      expect(prepared.truncated, post.language).toEqual([]);
      const drawn = await colours(await renderOnServer(scene, { photos: {}, logo: null }));
      expect(drawn.distinct, post.language).toBeGreaterThan(2);
    }
  });

  it("draws each character from its own slice, as the browser picks slices by unicode-range", () => {
    const words = "Hello 안녕 봄맞이 할인";
    const scene = composeScene(defaultDesign("announcement"), inputs({ language: "ko", headline: words }), 0, "1:1");
    const fonts = sceneFonts(scene);
    const text = scene.layers.find((layer) => layer.type === "text" && layer.slot === "headline");
    if (text?.type !== "text") throw new Error("no headline");
    const list = fonts(fontStack(text.style.font, text.text, scene.language), text.style.weight);
    const aliases = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    // Latin and several Hangul slices.
    expect(aliases.length).toBeGreaterThan(2);
    const ctx = createCanvas(1, 1).getContext("2d");
    const width = (family: string, value: string) => {
      ctx.font = `${text.style.weight} 40px ${family}`;
      return ctx.measureText(value).width;
    };
    // Each character measured in the one slice that has it, summed, is the whole line's width.
    let sum = 0;
    for (const char of words) {
      if (char === " ") {
        sum += width(`"${aliases[0]}"`, char);
        continue;
      }
      const own = aliases.map((alias) => ({ alias, w: width(`"${alias}"`, char), fallback: width(`"No Such Font"`, char) }));
      const hit = own.find((entry) => entry.w > 0 && Math.abs(entry.w - entry.fallback) > 0.01) ?? own[0]!;
      sum += hit.w;
    }
    expect(Math.abs(width(list, words) - sum)).toBeLessThan(1);
  });

  it("has a font file for every kit font, weight and language's common characters", () => {
    const common = "₩39,000 $12.50 €9 ₹499 20% — “x” · 'a' (b) & ! ? : ; / - …";
    const words: Record<string, string> = {
      en: `Spring sale ${common}`,
      ko: `봄맞이 할인 ${common}`,
      ja: `春のセール ${common}`,
      hi: `वसंत सेल ${common}`,
    };
    const missing: string[] = [];
    for (const font of BRAND_FONTS) {
      for (const weight of [400, 700] as const) {
        for (const [language, headline] of Object.entries(words)) {
          const scene = composeScene(defaultDesign("announcement"), inputs({ language, headline }), 0, "1:1");
          const styled: Scene = {
            ...scene,
            layers: scene.layers.map((layer) => (layer.type === "text" ? { ...layer, style: { ...layer.style, font: font.key, weight } } : layer)),
          };
          try {
            sceneFonts(styled);
          } catch (error) {
            missing.push(`${font.key} ${weight} ${language}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("refuses words no font file draws, so the page draws them instead", () => {
    const scene = composeScene(defaultDesign("announcement"), inputs({ headline: "Spring sale 🚲" }), 0, "1:1");
    expect(() => sceneFonts(scene)).toThrow(/No font draws/);
  });

  it("refuses an image that does not decode", async () => {
    await expect(decodeImage(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow();
  });

  it("loads the same stylesheets as the browser", () => {
    const browser = readFileSync("components/design/brand-fonts.ts", "utf8");
    const imported = [...browser.matchAll(/^import "(@fontsource[^"]+\.css)";/gm)].map((match) => match[1]);
    expect([...FONT_STYLESHEETS]).toEqual(imported);
  });
});
