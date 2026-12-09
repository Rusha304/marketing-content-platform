import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cutoutKey, cutoutOf, drawnImageUrls } from "@/lib/design/cutout-key";
import type { Scene } from "@/lib/design/scene";
import { cutoutPng, findCutout, type Rgba } from "@/lib/ingest/cutout";
import { mayHaveCutout } from "@/lib/jobs/handlers/cutout";

type Color = [number, number, number];

/** A picture made pixel by pixel: `paint` gives each pixel's colour (and alpha). */
function picture(width: number, height: number, paint: (x: number, y: number) => Color | [number, number, number, number]): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = paint(x, y) as [number, number, number, number?];
      const at = (y * width + x) * 4;
      data[at] = r;
      data[at + 1] = g;
      data[at + 2] = b;
      data[at + 3] = a;
    }
  }
  return { data, width, height };
}

/** A seeded random number, so every run makes the same pictures. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
}

const WHITE: Color = [255, 255, 255];
const RED: Color = [210, 30, 40];
const inCircle = (x: number, y: number, cx: number, cy: number, r: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r ** 2;
const alphaAt = (image: Rgba, x: number, y: number) => image.data[(y * image.width + x) * 4 + 3]!;

async function png(image: Rgba) {
  return new Uint8Array(await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).png().toBuffer());
}

async function jpeg(image: Rgba) {
  return new Uint8Array(await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).jpeg({ quality: 80 }).toBuffer());
}

describe("findCutout", () => {
  it("cuts a red shape out of a white background, trimmed to it with a small margin", () => {
    const image = picture(400, 300, (x, y) => (inCircle(x, y, 200, 150, 80) ? RED : WHITE));
    const found = findCutout(image);
    if (typeof found === "string") throw new Error(found);
    // The circle spans 120–280 by 70–230; the margin is about 3% of its 161 pixels.
    expect(found.box.x).toBeGreaterThanOrEqual(110);
    expect(found.box.x).toBeLessThanOrEqual(120);
    expect(found.box.y).toBeGreaterThanOrEqual(60);
    expect(found.box.y).toBeLessThanOrEqual(70);
    expect(found.box.x + found.box.width).toBeGreaterThanOrEqual(281);
    expect(found.box.x + found.box.width).toBeLessThanOrEqual(292);
    expect(found.box.y + found.box.height).toBeGreaterThanOrEqual(231);
    expect(found.box.y + found.box.height).toBeLessThanOrEqual(242);
    // Clear corners, a solid red middle, a soft edge.
    expect(alphaAt(found, 0, 0)).toBe(0);
    expect(alphaAt(found, found.width - 1, found.height - 1)).toBe(0);
    const middle = (Math.floor(found.height / 2) * found.width + Math.floor(found.width / 2)) * 4;
    expect([...found.data.subarray(middle, middle + 4)]).toEqual([...RED, 255]);
    const edgeRow = Math.floor(found.height / 2);
    const edge = [...Array(found.width).keys()].map((x) => alphaAt(found, x, edgeRow));
    expect(edge.some((a) => a > 0 && a < 255)).toBe(true);
  });

  it("works on any plain colour, not only white", () => {
    const blue: Color = [30, 60, 160];
    const found = findCutout(picture(300, 300, (x, y) => (x > 100 && x < 200 && y > 60 && y < 260 ? [250, 210, 40] : blue)));
    expect(typeof found).not.toBe("string");
  });

  it("gives a busy photo no cutout", () => {
    const next = random(7);
    const image = picture(320, 240, (x, y) => [
      Math.round(128 + 100 * Math.sin(x / 7) * next()),
      Math.round(100 + 80 * Math.cos(y / 5)),
      Math.round(255 * next()),
    ]);
    expect(findCutout(image)).toBe("busyBorder");
  });

  it("gives a dark, uneven edge no cutout", () => {
    const next = random(3);
    const image = picture(300, 300, (x, y) => {
      if (inCircle(x, y, 150, 150, 60)) return RED;
      const shade = Math.round(20 + 60 * next() + (x / 300) * 60);
      return [shade, shade, shade];
    });
    expect(typeof findCutout(image)).toBe("string");
  });

  it("gives a subject that fills the frame (a lifestyle shot) no cutout", () => {
    // A table top across the whole lower half, touching three sides.
    const image = picture(300, 300, (x, y) => (y > 120 ? [120, 80, 40] : WHITE));
    expect(["touchesBorder", "busyBorder"]).toContain(findCutout(image));
  });

  it("gives a page of words no cutout", () => {
    // Rows of letter-sized blocks: many pieces, none of them the subject.
    const image = picture(400, 300, (x, y) => {
      const inLine = y > 40 && y < 260 && (y - 40) % 30 < 14;
      const inLetter = x > 30 && x < 370 && (x - 30) % 16 < 9;
      return inLine && inLetter ? [20, 20, 20] : WHITE;
    });
    expect(["scattered", "noSubject"]).toContain(findCutout(image));
  });

  it("does not crash on a white product on white, and never cuts it apart", () => {
    // An off-white box with faint shading, on white.
    const image = picture(300, 300, (x, y) => {
      if (x > 90 && x < 210 && y > 50 && y < 250) {
        const shade = 250 - Math.round(((x - 90) / 120) * 6);
        return [shade, shade, shade - 2];
      }
      return WHITE;
    });
    const found = findCutout(image);
    if (typeof found !== "string") {
      // A sensible cutout: the box, whole.
      expect(found.box.x).toBeLessThanOrEqual(91);
      expect(found.box.x + found.box.width).toBeGreaterThanOrEqual(209);
    }
  });

  it("never cuts out only the dark part of a light product", () => {
    // A near-white tube with a coloured band across it: never just the band.
    const image = picture(300, 300, (x, y) => {
      if (x > 100 && x < 200 && y > 40 && y < 260) {
        if (y > 140 && y < 175) return [30, 90, 160];
        const shade = 247 - Math.round(((x - 100) / 100) * 7);
        return [shade, shade, shade - 1];
      }
      return WHITE;
    });
    const found = findCutout(image);
    if (typeof found !== "string") {
      expect(found.box.y).toBeLessThanOrEqual(41);
      expect(found.box.y + found.box.height).toBeGreaterThanOrEqual(259);
    }
  });

  it("trims an image that is already see-through around its subject", () => {
    const image = picture(200, 200, (x, y) => (inCircle(x, y, 100, 100, 40) ? [...RED, 255] : [0, 0, 0, 0]));
    const found = findCutout(image);
    if (typeof found === "string") throw new Error(found);
    expect(found.width).toBeLessThan(100);
    expect(alphaAt(found, 0, 0)).toBe(0);
  });

  it("refuses a picture too small to judge", () => {
    expect(findCutout(picture(20, 20, () => WHITE))).toBe("tooSmall");
  });
});

describe("cutoutPng", () => {
  it("writes a PNG with alpha from a PNG", async () => {
    const made = await cutoutPng(await png(picture(400, 300, (x, y) => (inCircle(x, y, 200, 150, 80) ? RED : WHITE))));
    expect(made).not.toBeNull();
    const meta = await sharp(made!.png).metadata();
    expect(meta.format).toBe("png");
    expect(meta.hasAlpha).toBe(true);
    expect(meta.width).toBe(made!.width);
  });

  it("cuts a product with a soft shadow out of a noisy JPEG", async () => {
    const next = random(11);
    const image = picture(480, 480, (x, y) => {
      // A bottle with a cap.
      if (x > 200 && x < 280 && y > 90 && y < 130) return [40, 40, 40];
      if (x > 180 && x < 300 && y >= 130 && y < 380) return [30, 110, 70];
      // Its shadow, fading out to the right of its foot.
      const shadow = y >= 370 && y < 395 && x > 170 && x < 360 ? Math.max(0, 40 - Math.abs(x - 250) / 3) : 0;
      const noise = Math.round((next() - 0.5) * 6);
      const v = 246 - shadow + noise;
      return [v, v, v - 3];
    });
    const made = await cutoutPng(await jpeg(image));
    expect(made).not.toBeNull();
    const raw = await sharp(made!.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const cut: Rgba = { data: new Uint8Array(raw.data), width: raw.info.width, height: raw.info.height };
    // The whole bottle is in, cap to foot, and the corners are clear.
    expect(cut.height).toBeGreaterThanOrEqual(290);
    expect(cut.width).toBeGreaterThanOrEqual(120);
    expect(alphaAt(cut, 0, 0)).toBe(0);
    expect(alphaAt(cut, cut.width - 1, 0)).toBe(0);
    expect(alphaAt(cut, Math.floor(cut.width / 2), Math.floor(cut.height / 2))).toBe(255);
  });

  it("never returns only the dark part of a light product from a JPEG", async () => {
    const next = random(13);
    const image = picture(300, 300, (x, y) => {
      if (x > 100 && x < 200 && y > 40 && y < 260) {
        if (y > 140 && y < 175) return [30, 90, 160];
        const shade = 247 - Math.round(((x - 100) / 100) * 7);
        return [shade, shade, shade - 1];
      }
      const v = 253 + Math.round(next() * 2);
      return [v, v, v];
    });
    const made = await cutoutPng(await jpeg(image));
    if (made) expect(made.height).toBeGreaterThanOrEqual(218);
  });

  it("returns null for a busy photo and for bytes that are not an image", async () => {
    const next = random(5);
    expect(await cutoutPng(await jpeg(picture(200, 200, () => [255 * next(), 255 * next(), 255 * next()].map(Math.round) as Color)))).toBeNull();
    await expect(cutoutPng(new TextEncoder().encode("not an image"))).rejects.toThrow();
  });
});

describe("which images may have a cutout", () => {
  const image = (role: string | null, description: string | null, extra: Record<string, unknown> = {}) => ({
    kind: "image",
    description,
    tags: { ...(role ? { role } : {}), ...extra },
  });

  it("allows product and other photos", () => {
    expect(mayHaveCutout(image("product", "A glass bottle of serum on a white background."))).toBe(true);
    expect(mayHaveCutout(image("scene", "A red handbag on a plain grey backdrop."))).toBe(true);
    expect(mayHaveCutout(image(null, null))).toBe(true);
  });

  it("never cuts a logo, a texture, a drawing, a picture of words, a video or what the AI made", () => {
    expect(mayHaveCutout(image("logo", "The brand's wordmark."))).toBe(false);
    expect(mayHaveCutout(image("texture", "Linen."))).toBe(false);
    expect(mayHaveCutout(image("graphic", "A drawing of a cake."))).toBe(false);
    expect(mayHaveCutout(image("other", "A poster reading 'Spring sale'."))).toBe(false);
    expect(mayHaveCutout(image("scene", "A bakery.", { generated: true }))).toBe(false);
    expect(mayHaveCutout({ kind: "video", description: null, tags: {} })).toBe(false);
  });
});

describe("cutout keys", () => {
  const id = "0b7c3a52-1f7e-4d8c-9a55-5b1f0d3e2a11";

  it("names a photo's cutout beside the photo", () => {
    expect(cutoutOf(cutoutKey(id))).toBe(id);
    expect(cutoutOf(id)).toBeNull();
  });

  it("loads a cutout only when the scene draws it", () => {
    const urls = { [id]: "https://x/photo", [cutoutKey(id)]: "https://x/cutout" };
    const layer = (assetId: string) =>
      ({ id: "photo", type: "image", x: 0, y: 0, width: 1, height: 1, assetId, style: { fit: "contain", focus: { x: 0.5, y: 0.5 } } }) as Scene["layers"][number];
    expect(drawnImageUrls(urls, [id, null], { layers: [layer(id)] })).toEqual({ [id]: "https://x/photo" });
    expect(drawnImageUrls(urls, [id, null], { layers: [layer(cutoutKey(id))] })).toEqual(urls);
  });
});
