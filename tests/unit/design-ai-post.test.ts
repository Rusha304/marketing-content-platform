import { describe, expect, it } from "vitest";
import { mockPostReading } from "@/lib/ai/post-image";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { buildAiPost, contactShadow, coverCrop, fitProblem, frameFromReading, frameFromScene, overlapShare, placeParts, type LayoutReading, type ReadElement } from "@/lib/design/ai-post";
import type { AiFrame } from "@/lib/design/ai-post-schema";
import { composeScene, drawnImages } from "@/lib/design/compose";
import { drawnImageUrls } from "@/lib/design/cutout-key";
import { DesignDoc, defaultDesign } from "@/lib/design/document";
import { setAiPost, setLayout, setTemplate } from "@/lib/design/edits";
import type { DesignInputs, PostCopy } from "@/lib/design/inputs";
import { presetComposition } from "@/lib/design/layout/presets";
import { LOGO_MIN } from "@/lib/design/layout/rules";
import { PRESETS } from "@/lib/design/layout/schema";
import { RATIOS, type Scene } from "@/lib/design/scene";

const PLATE = "5d2e8f41-3a7b-4c9d-8e1f-6b0a2c4d7e93";
const PLATE_WIDE = "7e4c1a93-2b8d-4f6e-9a0c-3d5b7f1e8c24";
const PHOTO = "0b8f1e52-7c4d-4a1b-9e3f-2d6c8a7b5e41";

const element = (role: ReadElement["role"], box: ReadElement["box"], extra: Partial<ReadElement> = {}): ReadElement => ({
  role,
  box,
  lines: 1,
  textColor: "#ffffff",
  fill: null,
  align: "left",
  bold: true,
  uppercase: false,
  shape: null,
  ...extra,
});

/** What the vision model reads off a square banner: words on the left, the product on the right. */
const SQUARE: LayoutReading = {
  elements: [
    element("headline", { x: 0.07, y: 0.12, width: 0.5, height: 0.1 }),
    element("headline", { x: 0.07, y: 0.23, width: 0.42, height: 0.1 }),
    element("subline", { x: 0.07, y: 0.37, width: 0.48, height: 0.08 }, { lines: 2, bold: false }),
    element("button", { x: 0.07, y: 0.78, width: 0.3, height: 0.09 }, { fill: "#ff5a1f", textColor: "#ffffff", shape: "pill" }),
    element("badge", { x: 0.72, y: 0.08, width: 0.2, height: 0.2 }, { fill: "#ffd400", textColor: "#141414", shape: "circle" }),
    element("logo", { x: 0.07, y: 0.9, width: 0.18, height: 0.06 }),
    element("product", { x: 0.55, y: 0.35, width: 0.4, height: 0.55 }),
  ],
};

const NEEDS = { subline: true, button: true, badge: true, logo: true };

function squareFrame(): AiFrame {
  const read = frameFromReading(SQUARE, { width: 1024, height: 1024 }, "1:1", PLATE, NEEDS);
  if (!("frame" in read)) throw new Error(read.reason);
  return read.frame;
}

function inputs(post: Partial<PostCopy> = {}, rest: Partial<DesignInputs> = {}): DesignInputs {
  return {
    post: {
      format: "single",
      language: "en",
      headline: "Fresh pasta every weekend",
      caption: "Handmade pasta, Saturday and Sunday.",
      cta: "Book a table",
      slides: [],
      assetId: PHOTO,
      imageText: { headline: "Fresh pasta every weekend", subline: "Handmade, Saturday and Sunday", cta: "Book a table", badge: "$12" },
      ...post,
    },
    badge: null,
    brand: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true },
    placeholder: (field) => `[${field}]`,
    ...rest,
  };
}

function aiDoc(): DesignDoc {
  const frame = squareFrame();
  return DesignDoc.parse({
    ...defaultDesign("announcement"),
    aiPost: { tries: 1, frames: { "1:1": frame, "4:5": { ...frame, plate: PLATE_WIDE } } },
  });
}

const layer = (scene: Scene, id: string) => scene.layers.find((item) => item.id === id);
const text = (scene: Scene, id: string) => {
  const found = layer(scene, id);
  return found?.type === "text" ? found.text : undefined;
};

describe("reading the finished image", () => {
  it("joins a headline read in pieces and keeps each part where the image put it", () => {
    const frame = squareFrame();
    expect(frame.plate).toBe(PLATE);
    expect(frame.headline.box).toEqual({ x: 0.07, y: 0.12, width: 0.5, height: 0.21 });
    expect(frame.headline.lines).toBe(2);
    expect(frame.subline?.lines).toBe(2);
    expect(frame.button).toMatchObject({ shape: "pill", fill: "#ff5a1f", color: "#ffffff" });
    expect(frame.badge).toMatchObject({ shape: "circle", fill: "#ffd400", color: "#141414" });
    // Read a little small: grown to its readable size, kept to its corner.
    expect(frame.logo).toEqual({ x: 0.07, y: 0.885, width: 0.2, height: 0.075 });
  });

  it("maps boxes through the crop when the image is wider than the canvas", () => {
    // A 16:9 image on a 1.91:1 canvas loses a strip above and below.
    const crop = coverCrop({ width: 1600, height: 900 }, "1.91:1");
    expect(crop.x).toBe(0);
    expect(crop.height).toBeCloseTo(1600 / 900 / 1.91, 5);
    const reading: LayoutReading = {
      elements: [element("headline", { x: 0.1, y: 0.5, width: 0.4, height: 0.1 }), element("button", { x: 0.1, y: 0.7, width: 0.2, height: 0.08 }, { fill: "#000000" })],
    };
    const read = frameFromReading(reading, { width: 1600, height: 900 }, "1.91:1", PLATE, { subline: false, button: true, badge: false, logo: false });
    if (!("frame" in read)) throw new Error(read.reason);
    expect(read.frame.headline.box.y).toBeCloseTo((0.5 - crop.y) / crop.height, 3);
    expect(read.frame.headline.box.height).toBeCloseTo(0.1 / crop.height, 3);
    expect(read.frame.button?.color).toBe("#ffffff");
  });

  it("refuses an image missing the headline, the button, the badge or the subline the post needs", () => {
    const without = (role: ReadElement["role"]): LayoutReading => ({ elements: SQUARE.elements.filter((item) => item.role !== role) });
    for (const role of ["headline", "button", "badge", "subline"] as const) {
      const read = frameFromReading(without(role), { width: 1024, height: 1024 }, "1:1", PLATE, NEEDS);
      expect(read).toEqual({ reason: expect.stringContaining(`no ${role}`) });
    }
    // A post with no offer does not need the badge.
    expect("frame" in frameFromReading(without("badge"), { width: 1024, height: 1024 }, "1:1", PLATE, { ...NEEDS, badge: false })).toBe(true);
  });

  it("refuses a part that lies off the canvas once the image is cropped", () => {
    const reading: LayoutReading = {
      elements: [element("headline", { x: 0.1, y: 0.02, width: 0.5, height: 0.1 }), element("button", { x: 0.1, y: 0.7, width: 0.2, height: 0.08 })],
    };
    // Fine on a square, but a 16:9 crop of a square image cuts the top off.
    expect("frame" in frameFromReading(reading, { width: 1000, height: 1000 }, "1:1", PLATE, { ...NEEDS, subline: false, badge: false, logo: false })).toBe(true);
    expect(frameFromReading(reading, { width: 1000, height: 1000 }, "1.91:1", PLATE, { ...NEEDS, subline: false, badge: false, logo: false })).toEqual({
      reason: expect.stringContaining("off the canvas"),
    });
  });

  it("gives the logo a free corner when the image shows none, and refuses when every corner is taken", () => {
    const noLogo: LayoutReading = { elements: SQUARE.elements.filter((item) => item.role !== "logo") };
    const read = frameFromReading(noLogo, { width: 1024, height: 1024 }, "1:1", PLATE, NEEDS);
    if (!("frame" in read)) throw new Error(read.reason);
    // Top left holds the headline and top right the badge: the logo goes to the bottom right... unless the product is there.
    expect(read.frame.logo).toBeDefined();
    const logo = read.frame.logo!;
    expect(logo.width).toBeCloseTo(LOGO_MIN.w, 3);
    for (const part of [read.frame.headline.box, read.frame.button!.box, read.frame.badge!.box]) {
      const apart = logo.x + logo.width <= part.x || part.x + part.width <= logo.x || logo.y + logo.height <= part.y || part.y + part.height <= logo.y;
      expect(apart).toBe(true);
    }
    const crowded: LayoutReading = { elements: [...noLogo.elements, element("product", { x: 0, y: 0, width: 1, height: 1 })] };
    expect(frameFromReading(crowded, { width: 1024, height: 1024 }, "1:1", PLATE, NEEDS)).toEqual({ reason: expect.stringContaining("logo") });
  });
});

describe("the rebuilt post", () => {
  it("is the plate with the post's own words, button, badge and real logo as layers the editor knows", () => {
    const scene = composeScene(aiDoc(), inputs(), 0, "1:1");
    expect(scene.layers[0]).toMatchObject({ id: "background", type: "image", assetId: PLATE, x: 0, y: 0, width: 1, height: 1 });
    expect(text(scene, "headline")).toBe("Fresh pasta every weekend");
    expect(text(scene, "subhead")).toBe("Handmade, Saturday and Sunday");
    expect(text(scene, "cta")).toBe("Book a table");
    expect(text(scene, "badge")).toBe("$12");
    expect(layer(scene, "cta-button")).toMatchObject({ type: "shape", style: { fill: "#ff5a1f", radius: 0.5 } });
    expect(layer(scene, "badge-shape")).toMatchObject({ type: "shape", style: { fill: "#ffd400", kind: "ellipse" } });
    // In the brand's fonts, in the colours the image used.
    const headline = layer(scene, "headline");
    expect(headline?.type === "text" && headline.style.font).toBe(DEFAULT_FONTS.heading);
    expect(headline?.type === "text" && headline.style.color).toBe("#ffffff");
    expect(scene.language).toBe("en");
  });

  it("draws the real logo, never cropped, at least at the readable minimum", () => {
    const scene = composeScene(aiDoc(), inputs(), 0, "1:1");
    const logo = layer(scene, "logo");
    expect(logo).toMatchObject({ type: "logo", style: { fit: "contain" } });
    expect(logo!.width).toBeGreaterThanOrEqual(LOGO_MIN.w - 1e-6);
    expect(logo!.height).toBeGreaterThanOrEqual(LOGO_MIN.h - 1e-6);
    expect(logo!.x).toBeGreaterThanOrEqual(0);
    expect(logo!.y + logo!.height).toBeLessThanOrEqual(1);
    // A bigger logo, asked for by a person, still applies.
    const bigger = composeScene({ ...aiDoc(), logoScale: 1.3 }, inputs(), 0, "1:1");
    expect(layer(bigger, "logo")!.width).toBeGreaterThan(logo!.width);
    // Without a logo in the kit, none is drawn.
    expect(layer(composeScene(aiDoc(), inputs({}, { brand: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: false } }), 0, "1:1"), "logo")).toBeUndefined();
  });

  it("widens the button about its centre to hold a longer label, inside the margins, and never cuts it", () => {
    const frame = squareFrame();
    const short = placeParts(frame, "1:1", { headline: "Hi", subhead: "", body: "", cta: "Go", badge: null, photo: null }, false);
    const long = placeParts(frame, "1:1", { headline: "Hi", subhead: "", body: "", cta: "Reserve your weekend table", badge: null, photo: null }, false);
    expect(short.button!.shape.width).toBeCloseTo(frame.button!.box.width, 4);
    expect(long.button!.shape.width).toBeGreaterThan(frame.button!.box.width);
    expect(long.button!.shape.x).toBeGreaterThanOrEqual(0.03 - 1e-9);
    expect(long.button!.shape.x + long.button!.shape.width).toBeLessThanOrEqual(0.97 + 1e-9);
    expect(long.button!.label.maxLines).toBe(1);
    // A label that would not fit even across the canvas fails the gate rather than being cut.
    const huge = fitProblem(frame, "1:1", { headline: "Hi", subhead: "", body: "", cta: "Reserve your table for the whole long weekend today please", badge: null, photo: null }, false);
    expect(huge).toContain("button label too wide");
  });

  it("draws another language's words in the same places, from the same plate", () => {
    const korean = inputs({
      language: "ko",
      headline: "주말마다 신선한 파스타",
      imageText: { headline: "주말마다 신선한 파스타", subline: "토요일과 일요일, 직접 만든 파스타", cta: "예약하기", badge: "₩12,000" },
    });
    const en = composeScene(aiDoc(), inputs(), 0, "4:5");
    const ko = composeScene(aiDoc(), korean, 0, "4:5");
    expect(ko.layers[0]).toMatchObject({ assetId: PLATE_WIDE });
    expect(text(ko, "headline")).toBe("주말마다 신선한 파스타");
    expect(text(ko, "badge")).toBe("₩12,000");
    expect(ko.language).toBe("ko");
    for (const id of ["headline", "subhead"]) {
      const a = layer(en, id)!;
      const b = layer(ko, id)!;
      expect([b.x, b.y, b.width, b.height]).toEqual([a.x, a.y, a.width, a.height]);
    }
    expect(fitProblem(squareFrame(), "1:1", { headline: "주말마다 신선한 파스타", subhead: "토요일과 일요일", body: "", cta: "예약하기", badge: "₩12,000", photo: null }, true)).toBeNull();
    // A headline longer than the image's own is given more room (smaller, taller, wider) rather than refused...
    const long = "Handmade fresh pasta every single weekend of the year at our little family kitchen downtown, with sauces made from scratch";
    expect(fitProblem(squareFrame(), "1:1", { headline: long, subhead: "", body: "", cta: "Book", badge: "$12", photo: null }, true)).toBeNull();
    // ...and only one that no room could hold is caught.
    const endless = Array.from({ length: 8 }, () => long).join(" ");
    expect(fitProblem(squareFrame(), "1:1", { headline: endless, subhead: "", body: "", cta: "Book", badge: "$12", photo: null }, true)).toContain("headline too long");
  });

  it("types over a part, moves it, and switches back to a template or layout", () => {
    const doc = { ...aiDoc(), text: { "0:headline": "Pasta night" }, frames: { "0:1:1": { layers: { headline: { x: 0.1 } } } } };
    const scene = composeScene(doc, inputs(), 0, "1:1");
    expect(text(scene, "headline")).toBe("Pasta night");
    expect(layer(scene, "headline")!.x).toBe(0.1);
    const template = setTemplate(doc, "announcement");
    expect(template.aiPost).toBeUndefined();
    expect(layer(composeScene(template, inputs(), 0, "1:1"), "background")?.type).not.toBe("image");
    const back = setAiPost(template, doc.aiPost!);
    expect(back.aiPost).toEqual(doc.aiPost);
    expect(composeScene(back, inputs(), 0, "1:1").layers[0]).toMatchObject({ assetId: PLATE });
    const layout = { ...aiDoc(), layout: undefined };
    expect(() => setLayout(layout, {} as never)).toThrow(RangeError);
  });

  it("is drawn only for a single image at a size it has a plate for, and its plates are fetched with the photo", () => {
    const doc = aiDoc();
    // No plate for 1.91:1: the layout or template is drawn there.
    expect(composeScene(doc, inputs(), 0, "1.91:1").layers.some((item) => item.type === "image" && item.assetId === PLATE)).toBe(false);
    const carousel = inputs({ format: "carousel", slides: [{ headline: "One" }, { headline: "Two" }] });
    expect(composeScene(doc, carousel, 0, "1:1").layers.some((item) => item.id === "background" && item.type === "image")).toBe(false);
    expect(drawnImages(doc, PHOTO)).toEqual([PHOTO, PLATE, PLATE_WIDE]);
    expect(drawnImages({ ...doc, photo: null }, PHOTO)).toEqual([PLATE, PLATE_WIDE]);
  });

  it("builds every part inside the canvas at every size, from the offline banner's own reading", () => {
    const content = { headline: "Fresh pasta every weekend", subhead: "Handmade, Saturday and Sunday", body: "", cta: "Book a table", badge: "$12", photo: null };
    for (const ratio of Object.keys(RATIOS) as (keyof typeof RATIOS)[]) {
      const image = { width: 1000, height: Math.round((1000 * RATIOS[ratio].height) / RATIOS[ratio].width) };
      const read = frameFromReading(mockPostReading(ratio, NEEDS), image, ratio, PLATE, NEEDS);
      if (!("frame" in read)) throw new Error(`${ratio}: ${read.reason}`);
      expect(fitProblem(read.frame, ratio, content, true), ratio).toBeNull();
      const built = buildAiPost(read.frame, ratio, { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true }, content);
      expect(built.layers.filter(Boolean)).toHaveLength(8);
      for (const item of built.layers) {
        if (!item) continue;
        expect(item.x, `${ratio} ${item.id}`).toBeGreaterThanOrEqual(-1e-6);
        expect(item.y, `${ratio} ${item.id}`).toBeGreaterThanOrEqual(-1e-6);
        expect(item.x + item.width, `${ratio} ${item.id}`).toBeLessThanOrEqual(1 + 1e-6);
        expect(item.y + item.height, `${ratio} ${item.id}`).toBeLessThanOrEqual(1 + 1e-6);
      }
    }
  });
});

describe("the quality gate", () => {
  it("grows a logo read too small to its readable size, and moves one the words crowd to a free corner", () => {
    const tiny: LayoutReading = { elements: [...SQUARE.elements.filter((item) => item.role !== "logo"), element("logo", { x: 0.07, y: 0.92, width: 0.06, height: 0.03 })] };
    const grown = frameFromReading(tiny, { width: 1024, height: 1024 }, "1:1", PLATE, NEEDS);
    if (!("frame" in grown)) throw new Error(grown.reason);
    expect(grown.frame.logo!.width).toBeGreaterThanOrEqual(LOGO_MIN.w - 1e-6);
    expect(grown.frame.logo!.height).toBeGreaterThanOrEqual(LOGO_MIN.h - 1e-6);
    // Kept to its corner: the bottom left.
    expect(grown.frame.logo!.x).toBeCloseTo(0.07, 4);
    expect(grown.frame.logo!.y + grown.frame.logo!.height).toBeCloseTo(0.95, 4);

    // Read beside the headline, where the words would cover it: it goes to a corner nothing touches.
    const crowded: LayoutReading = { elements: [...SQUARE.elements.filter((item) => item.role !== "logo"), element("logo", { x: 0.45, y: 0.15, width: 0.1, height: 0.04 })] };
    const moved = frameFromReading(crowded, { width: 1024, height: 1024 }, "1:1", PLATE, NEEDS);
    if (!("frame" in moved)) throw new Error(moved.reason);
    const logo = moved.frame.logo!;
    expect(logo.width).toBeGreaterThanOrEqual(LOGO_MIN.w - 1e-6);
    for (const part of [moved.frame.headline.box, moved.frame.subline!.box, moved.frame.button!.box, moved.frame.badge!.box]) {
      const apart = logo.x + logo.width <= part.x || part.x + part.width <= logo.x || logo.y + logo.height <= part.y || part.y + part.height <= logo.y;
      expect(apart).toBe(true);
    }
  });

  it("moves parts that run into each other apart, keeps everything off the logo, and refuses only when there is no room", () => {
    const content = { headline: "Fresh pasta", subhead: "Every weekend", body: "", cta: "Book", badge: "$12", photo: null };
    const frame = squareFrame();
    expect(fitProblem(frame, "1:1", content, true)).toBeNull();
    const clear = (parts: ReturnType<typeof placeParts>) => {
      const boxes = [parts.headline?.box, parts.subhead?.box, parts.button?.shape, parts.badge?.shape, parts.logo].filter((box) => box !== null && box !== undefined);
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const [a, b] = [boxes[i]!, boxes[j]!];
          const overlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
          expect(overlap).toBeLessThan(1e-9);
        }
    };
    // The button read on top of the subline: moved clear of it.
    const onSubline = { ...frame, button: { ...frame.button!, box: { ...frame.subline!.box } } };
    expect(fitProblem(onSubline, "1:1", content, true)).toBeNull();
    clear(placeParts(onSubline, "1:1", content, true));
    // The badge touching the logo: moved off it.
    const onLogo = { ...frame, badge: { ...frame.badge!, shape: "pill" as const, box: { x: frame.logo!.x + frame.logo!.width - 0.02, y: frame.logo!.y, width: 0.2, height: 0.05 } } };
    expect(fitProblem(onLogo, "1:1", content, true)).toBeNull();
    clear(placeParts(onLogo, "1:1", content, true));
    // A button over a headline that fills the canvas has nowhere to go.
    const full = { ...frame, headline: { ...frame.headline, box: { x: 0.03, y: 0.03, width: 0.94, height: 0.94 } }, button: { ...frame.button!, box: { x: 0.3, y: 0.4, width: 0.3, height: 0.1 } } };
    expect(fitProblem(full, "1:1", content, true)).toContain("overlap");
  });
});

describe("the real product", () => {
  const PHOTO_ID = "8f0c1d2e-3b4a-4c5d-9e6f-7a8b9c0d1e2f";
  const content = { headline: "Fresh pasta", subhead: "Every weekend", body: "", cta: "Book", badge: "$12", photo: PHOTO_ID };

  it("is placed where the image showed it, and an image without one is refused when the plate was cleaned of it", () => {
    const read = frameFromReading(mockPostReading("4:5", NEEDS), { width: 1000, height: 1250 }, "4:5", PLATE, { ...NEEDS, product: true });
    if (!("frame" in read)) throw new Error(read.reason);
    expect(read.frame.product).toEqual({ x: 0.5, y: 0.6, width: 0.42, height: 0.34 });
    const without = { elements: mockPostReading("4:5", NEEDS).elements.filter((item) => item.role !== "product") };
    expect(frameFromReading(without, { width: 1000, height: 1250 }, "4:5", PLATE, { ...NEEDS, product: true })).toEqual({ reason: "no product was found at 4:5" });
    // Kept in the plate (no product photo was given): no place is stored for it.
    const kept = frameFromReading(mockPostReading("4:5", NEEDS), { width: 1000, height: 1250 }, "4:5", PLATE, NEEDS);
    expect("frame" in kept && kept.frame.product).toBeFalsy();
  });

  it("is drawn whole from its cutout, else from the photo, over the plate and under the words", () => {
    const frame = { ...squareFrame(), product: { x: 0.5, y: 0.55, width: 0.4, height: 0.35 } };
    const look = { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true };
    const cut = buildAiPost(frame, "1:1", look, { ...content, photoCutout: true }).layers.filter(Boolean);
    expect(cut[1]).toMatchObject({ id: "photo", type: "image", slot: "photo", ...frame.product, assetId: `${PHOTO_ID}:cutout`, style: { fit: "contain" } });
    expect(cut.findIndex((layer) => layer!.id === "headline")).toBeGreaterThan(1);
    const photo = buildAiPost(frame, "1:1", look, content).layers.filter(Boolean);
    expect(photo[1]).toMatchObject({ id: "photo", assetId: PHOTO_ID, style: { fit: "contain" } });
    // A plate that keeps its product draws no other.
    expect(buildAiPost(squareFrame(), "1:1", look, content).layers.some((layer) => layer?.id === "photo")).toBe(false);
  });

  it("survives the design rules and a person's move, and its cutout is the image the graphic loads", () => {
    const product = { x: 0.5, y: 0.55, width: 0.4, height: 0.35 };
    const doc = DesignDoc.parse({ ...defaultDesign("announcement"), aiPost: { tries: 1, frames: { "1:1": { ...squareFrame(), product } } } });
    const withCutout = inputs({}, { photoCutouts: { [PHOTO]: true } });
    const scene = composeScene(doc, withCutout, 0, "1:1");
    const drawn = layer(scene, "photo");
    expect(drawn).toMatchObject({ type: "image", assetId: `${PHOTO}:cutout`, ...product, style: { fit: "contain" } });
    expect(scene.layers.findIndex((item) => item.id === "photo")).toBe(1);
    const links = { [PHOTO]: "https://example.test/photo.png", [`${PHOTO}:cutout`]: "https://example.test/cutout.png", [PLATE]: "https://example.test/plate.png" };
    expect(drawnImageUrls(links, drawnImages(doc, PHOTO), scene)).toEqual(links);

    // Moved by a person: drawn where they put it.
    const moved = composeScene({ ...doc, frames: { "0:1:1": { layers: { photo: { x: 0.1, y: 0.2 } } } } }, withCutout, 0, "1:1");
    expect(layer(moved, "photo")).toMatchObject({ x: 0.1, y: 0.2, assetId: `${PHOTO}:cutout` });
    // Without a cutout, the photo itself, whole.
    expect(layer(composeScene(doc, inputs(), 0, "1:1"), "photo")).toMatchObject({ assetId: PHOTO, style: { fit: "contain" } });
  });
});

describe("the places, from the art director's layout", () => {
  const content = { headline: "Fresh pasta every weekend", subhead: "Handmade, Saturday and Sunday", body: "", cta: "Book a table", badge: "$12", photo: PHOTO };

  it("takes each part's box from the engine at every size, and the words fit them as the engine set them", () => {
    const refused: string[] = [];
    for (const preset of PRESETS) {
      const doc = DesignDoc.parse({ ...defaultDesign("announcement"), layout: presetComposition(preset, { product: true, offer: true }) });
      for (const ratio of Object.keys(RATIOS) as (keyof typeof RATIOS)[]) {
        const scene = composeScene(doc, inputs({}, { photoCutouts: { [PHOTO]: true } }), 0, ratio);
        const read = frameFromScene(scene, PLATE, DEFAULT_COLORS.accent);
        if (!("frame" in read)) {
          // Only a photo that fills the canvas under the words is refused: it is a background, not a product.
          expect(read.reason, `${preset} ${ratio}`).toContain("photo lies under its words");
          refused.push(`${preset} ${ratio}`);
          continue;
        }
        const at = (id: string) => layer(scene, id)!;
        expect(read.frame.headline.box.x, `${preset} ${ratio}`).toBeCloseTo(at("headline").x, 3);
        expect(read.frame.headline.box.y, `${preset} ${ratio}`).toBeGreaterThanOrEqual(at("headline").y - 1e-3);
        expect(read.frame.headline.box.y + read.frame.headline.box.height).toBeLessThanOrEqual(at("headline").y + at("headline").height + 1e-3);
        if (read.frame.button) expect(read.frame.button.box).toEqual({ x: expect.closeTo(at("cta-button").x, 3), y: expect.closeTo(at("cta-button").y, 3), width: expect.closeTo(at("cta-button").width, 3), height: expect.closeTo(at("cta-button").height, 3) });
        if (read.frame.logo) expect(read.frame.logo.x).toBeCloseTo(at("logo").x, 3);
        // The product where the layout put it; a full-bleed photo (a background), or none at this size (a poster),
        // leaves it in a free place clear of the words and the logo.
        expect(read.frame.product, `${preset} ${ratio}`).toBeDefined();
        const photo = layer(scene, "photo");
        const words = [read.frame.headline.box, read.frame.subline?.box, read.frame.button?.box, read.frame.badge?.box, read.frame.logo];
        const free = !photo || photo.width * photo.height > 0.7 || words.some((box) => box && overlapShare(box, { x: photo.x, y: photo.y, width: photo.width, height: photo.height }) > 0.2);
        if (!free) expect(read.frame.product!.x, `${preset} ${ratio}`).toBeCloseTo(photo.x, 3);
        else for (const box of words) if (box) expect(overlapShare(box, read.frame.product!), `${preset} ${ratio}`).toBe(0);
        expect(fitProblem(read.frame, ratio, content, true), `${preset} ${ratio}`).toBeNull();
      }
    }
    // A full-bleed photo is a background: the product then stands in the largest free place instead, so none is refused.
    expect(refused).toEqual([]);
  });

  it("stands the product in a free place when the layout shows no photo at a size (a poster of words)", () => {
    const doc = DesignDoc.parse({ ...defaultDesign("announcement"), layout: presetComposition("statement", { offer: true }) });
    const scene = composeScene(doc, inputs({ assetId: null }), 0, "4:5");
    expect(scene.layers.some((item) => item.type === "image" && item.slot === "photo")).toBe(false);
    const read = frameFromScene(scene, PLATE, DEFAULT_COLORS.accent, true);
    if (!("frame" in read)) throw new Error(read.reason);
    const { product, headline, subline, button, badge, logo } = read.frame;
    expect(product).toBeDefined();
    for (const box of [headline.box, subline?.box, button?.box, badge?.box, logo]) if (box) expect(overlapShare(box, product!)).toBe(0);
  });

  it("leaves the product out when the post has none, and still works", () => {
    const doc = DesignDoc.parse({ ...defaultDesign("announcement"), layout: presetComposition("statement", { offer: true }) });
    const read = frameFromScene(composeScene(doc, inputs({ assetId: null }), 0, "4:5"), PLATE, DEFAULT_COLORS.accent, false);
    if (!("frame" in read)) throw new Error(read.reason);
    expect(read.frame.product).toBeUndefined();
  });

  it("draws a panel behind words on a busy picture and a soft shadow under the product, and both survive the design rules", () => {
    const product = { x: 0.5, y: 0.5, width: 0.4, height: 0.4 };
    const shadow = contactShadow(product, "1:1", 0.5);
    // A tall product drawn "contain" is as tall as its box: the shadow sits at its foot, narrower than the box.
    expect(shadow.y + shadow.height / 2).toBeCloseTo(0.9, 1);
    expect(shadow.width).toBeLessThan(product.width);
    const frame = { ...squareFrame(), headline: { ...squareFrame().headline, scrim: { fill: "#fbf7f0", opacity: 0.78 } }, product, shadow };
    const doc = DesignDoc.parse({ ...defaultDesign("announcement"), aiPost: { tries: 1, frames: { "1:1": frame } } });
    const scene = composeScene(doc, inputs({}, { photoCutouts: { [PHOTO]: true } }), 0, "1:1");
    const ids = scene.layers.map((item) => item.id);
    expect(ids.indexOf("photo-shadow")).toBeGreaterThan(ids.indexOf("background"));
    expect(ids.indexOf("photo-shadow")).toBeLessThan(ids.indexOf("photo"));
    expect(ids.indexOf("words-panel")).toBe(ids.indexOf("headline") - 1);
    expect(layer(scene, "words-panel")).toMatchObject({ type: "shape", style: { fill: "#fbf7f0", opacity: 0.78 } });
    // Stored designs without them stay valid and draw neither.
    const plain = composeScene(aiDoc(), inputs(), 0, "1:1").layers.map((item) => item.id);
    expect(plain).not.toContain("photo-shadow");
    expect(plain).not.toContain("words-panel");
  });

  it("draws one rounded panel around both the headline and the subline when both need one, never a box per text", () => {
    const base = squareFrame();
    expect(base.subline).toBeDefined();
    const scrim = { fill: "#fbf7f0", opacity: 0.85 };
    const frame = { ...base, headline: { ...base.headline, scrim }, subline: { ...base.subline!, scrim } };
    const doc = DesignDoc.parse({ ...defaultDesign("announcement"), aiPost: { tries: 1, frames: { "1:1": frame } } });
    const scene = composeScene(doc, inputs(), 0, "1:1");
    const shapes = scene.layers.filter((item) => item.type === "shape" && item.id.endsWith("panel"));
    expect(shapes.map((item) => item.id)).toEqual(["words-panel"]);
    const panel = layer(scene, "words-panel")!;
    const ids = scene.layers.map((item) => item.id);
    expect(ids.indexOf("words-panel")).toBeLessThan(ids.indexOf("headline"));
    expect(ids.indexOf("words-panel")).toBeLessThan(ids.indexOf("subhead"));
    for (const id of ["headline", "subhead"]) {
      const text = layer(scene, id)!;
      expect(panel.x).toBeLessThanOrEqual(text.x);
      expect(panel.y).toBeLessThanOrEqual(text.y);
      expect(panel.x + panel.width).toBeGreaterThanOrEqual(text.x + text.width - 1e-4);
      expect(panel.y + panel.height).toBeGreaterThanOrEqual(text.y + text.height - 1e-4);
    }
    // Padded evenly, rounded about 0.04 of the canvas's short side, in the page colour.
    expect(panel).toMatchObject({ type: "shape", style: { fill: "#fbf7f0", opacity: 0.85 } });
    const radius = panel.type === "shape" ? panel.style.radius : 0;
    expect((radius ?? 0) * Math.min(panel.width, panel.height)).toBeCloseTo(0.04, 2);
  });
});
