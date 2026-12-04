import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors } from "@/lib/brand/defaults";
import { TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { RATIO_KEYS, RATIOS, type Layer, type Ratio, type Scene, type TextLayer } from "@/lib/design/scene";
import { buildScene, type FrameKind, type TemplateContent, type TemplateLook } from "@/lib/design/templates";

const PHOTO = "5b0f4c1e-2a6d-4f3b-9c8e-1d2e3f4a5b6c";
const EPSILON = 1e-9;
const KINDS: FrameKind[] = ["single", "cover", "content", "closing"];

const FULL: TemplateContent = {
  headline: "Every bike in the shop is on sale this spring",
  subhead: "Twenty years of fitting riders to the right frame.",
  body: "Bring your old bike in and we will check it over for free while you shop.",
  cta: "Shop now",
  badge: "20% off",
  photo: PHOTO,
};

function look(options: { hasLogo?: boolean; colors?: BrandColors } = {}): TemplateLook {
  return { colors: options.colors ?? DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: options.hasLogo ?? true };
}

/** Each mix of photo, logo and badge. */
const VARIANTS = [true, false].flatMap((withPhoto) =>
  [true, false].flatMap((hasLogo) => [true, false].map((withBadge) => ({ withPhoto, hasLogo, withBadge }))),
);

type Variant = (typeof VARIANTS)[number];

function sceneFor(template: TemplateKey, kind: FrameKind, ratio: Ratio, variant: Variant): Scene {
  const content = { ...FULL, photo: variant.withPhoto ? PHOTO : null, badge: variant.withBadge ? FULL.badge : null };
  return buildScene(template, kind, ratio, look({ hasLogo: variant.hasLogo }), content);
}

/** Which design draws a frame: every template uses the carousel set for slides. */
function designOf(template: TemplateKey, kind: FrameKind): string {
  if (kind !== "single") return kind;
  return template === "carousel" ? "announcement" : template;
}

/** The text slots each design shows when the copy has them. */
const TEXT_SLOTS: Record<string, string[]> = {
  "photo-overlay": ["headline", "subhead", "cta", "badge"],
  split: ["headline", "subhead", "cta", "badge"],
  announcement: ["headline", "subhead", "cta", "badge"],
  "offer-badge": ["headline", "subhead", "cta", "badge"],
  quote: ["headline", "subhead", "cta"],
  "offer-poster": ["headline", "subhead", "cta", "badge"],
  editorial: ["headline", "subhead", "cta", "badge"],
  spotlight: ["headline", "subhead", "cta", "badge"],
  sticker: ["headline", "subhead", "cta", "badge"],
  cover: ["headline", "subhead", "badge"],
  content: ["headline", "body"],
  closing: ["headline", "body", "cta"],
};

const WITH_PHOTO = new Set(["photo-overlay", "split", "editorial", "spotlight", "sticker", "cover"]);

/** A second kit, unlike the default in every colour. */
const TEAL: BrandColors = { primary: "#0f766e", secondary: "#a16207", accent: "#7c3aed", background: "#fefce8", text: "#1c1917" };

/** Every colour a scene draws: its background, fills, gradient stops, outlines and text. */
function coloursOf(scene: Scene): string[] {
  const colours = [scene.background];
  for (const layer of scene.layers) {
    if (layer.type === "shape") {
      colours.push(layer.style.fill, ...(layer.style.gradient?.stops.map((stop) => stop.color) ?? []));
      if (layer.style.stroke) colours.push(layer.style.stroke.color);
    }
    if (layer.type === "text") {
      colours.push(layer.style.color);
      if (layer.style.shadow) colours.push(layer.style.shadow.color);
    }
  }
  return colours;
}

/** Text drawn as ornament rather than read: the quote mark and the offer poster's outlined echo. */
const DISPLAY_TEXT = new Set(["quote-mark", "badge-echo"]);

const texts = (scene: Scene): TextLayer[] => scene.layers.filter((layer): layer is TextLayer => layer.type === "text");
const textSlots = (scene: Scene) => texts(scene).flatMap((layer) => (layer.slot ? [layer.slot] : []));
const ids = (scene: Scene) => scene.layers.map((layer) => layer.id);

function overlaps(a: Layer, b: Layer): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > EPSILON && height > EPSILON;
}

const CASES = TEMPLATE_KEYS.flatMap((template) =>
  KINDS.flatMap((kind) => RATIO_KEYS.map((ratio) => ({ template, kind, ratio }))),
);

describe.each(CASES)("$template as a $kind frame at $ratio", ({ template, kind, ratio }) => {
  const scenes = VARIANTS.map((variant) => ({ variant, scene: sceneFor(template, kind, ratio, variant) }));
  const design = designOf(template, kind);
  const aspect = RATIOS[ratio].width / RATIOS[ratio].height;
  const landscape = ratio === "1.91:1";

  it("keeps every layer on the canvas, with unique ids an edit can name", () => {
    for (const { scene } of scenes) {
      expect(scene.ratio).toBe(ratio);
      expect(new Set(ids(scene)).size).toBe(scene.layers.length);
      for (const layer of scene.layers) {
        expect(layer.id).toMatch(/^[a-z0-9-]{1,40}$/);
        expect(layer.x).toBeGreaterThanOrEqual(-EPSILON);
        expect(layer.y).toBeGreaterThanOrEqual(-EPSILON);
        expect(layer.width).toBeGreaterThan(0);
        expect(layer.height).toBeGreaterThan(0);
        expect(layer.x + layer.width).toBeLessThanOrEqual(1 + EPSILON);
        expect(layer.y + layer.height).toBeLessThanOrEqual(1 + EPSILON);
      }
    }
  });

  it("keeps text inside a safe margin, apart, and able to hold a line", () => {
    for (const { scene } of scenes) {
      const layers = texts(scene);
      for (const layer of layers) {
        expect(layer.x).toBeGreaterThanOrEqual(0.05 - EPSILON);
        expect(layer.y).toBeGreaterThanOrEqual(0.05 - EPSILON);
        expect(layer.x + layer.width).toBeLessThanOrEqual(0.95 + EPSILON);
        expect(layer.y + layer.height).toBeLessThanOrEqual(0.95 + EPSILON);
        // Font sizes are fractions of the width, heights of the height.
        expect(layer.height).toBeGreaterThanOrEqual(layer.style.size * layer.style.lineHeight * aspect - 1e-6);
        expect(layer.style.minSize).toBeLessThanOrEqual(layer.style.size);
        if (ratio === "9:16") {
          // Stories draw their own controls over the top and bottom.
          expect(layer.y).toBeGreaterThanOrEqual(0.1 - EPSILON);
          expect(layer.y + layer.height).toBeLessThanOrEqual(0.9 + EPSILON);
        }
      }
      for (const [index, a] of layers.entries()) {
        for (const b of layers.slice(index + 1)) {
          expect(overlaps(a, b), `${a.id} and ${b.id}`).toBe(false);
        }
      }
    }
  });

  it("never lets text shrink below a readable size", () => {
    for (const { scene } of scenes) {
      for (const layer of texts(scene)) {
        if (!layer.slot) continue;
        const floor = layer.slot === "headline" ? (landscape ? 0.034 : 0.04) : landscape ? 0.02 : 0.024;
        expect(layer.style.minSize, layer.id).toBeGreaterThanOrEqual(floor);
      }
    }
  });

  it("sets headlines in the heading font and reading text in the body font", () => {
    const fonts = DEFAULT_FONTS;
    // Different defaults, so a slip from one font to the other shows.
    expect(fonts.body).not.toBe(fonts.heading);
    for (const { scene } of scenes) {
      for (const layer of texts(scene)) {
        if (layer.slot === "headline") {
          expect(layer.style).toMatchObject({ font: fonts.heading, weight: 700 });
        } else if (layer.slot === "badge" || DISPLAY_TEXT.has(layer.id)) {
          // An offer, its echo and a quote mark are display type: either font suits them.
          expect([fonts.heading, fonts.body], layer.id).toContain(layer.style.font);
        } else {
          expect(layer.style.font, layer.id).toBe(fonts.body);
        }
      }
    }
  });

  it("shows the slots the copy fills, the logo only with a logo, and the badge only with badge text", () => {
    for (const { variant, scene } of scenes) {
      const expected = TEXT_SLOTS[design]?.filter((slot) => slot !== "badge" || variant.withBadge);
      expect(textSlots(scene).sort()).toEqual(expected?.sort());
      // Content slides stay quiet: the cover and closing carry the logo.
      expect(ids(scene).includes("logo")).toBe(variant.hasLogo && design !== "content");
      const logo = scene.layers.find((layer) => layer.id === "logo");
      if (logo) expect(logo).toMatchObject({ type: "logo", slot: "logo" });
      if (!variant.withBadge) expect(ids(scene)).not.toContain("badge-shape");
    }
  });

  it("leaves out empty text", () => {
    const content = { ...FULL, subhead: "", body: "", cta: "  ", badge: "" };
    const scene = buildScene(template, kind, ratio, look(), content);
    expect(textSlots(scene)).toEqual(["headline"]);
    expect(ids(scene)).not.toContain("cta-button");
    const blank = buildScene(template, kind, ratio, look(), { ...content, headline: "" });
    expect(texts(blank)).toEqual([]);
  });

  it("fills the photo area with the photo, or with brand colour when there is none", () => {
    for (const { variant, scene } of scenes) {
      const photo = scene.layers.find((layer) => layer.id === "photo");
      if (!WITH_PHOTO.has(design)) {
        expect(photo).toBeUndefined();
        continue;
      }
      expect(photo?.slot).toBe("photo");
      if (variant.withPhoto) {
        expect(photo).toMatchObject({ type: "image", assetId: PHOTO, style: { focus: { x: 0.5, y: 0.5 } } });
      } else {
        expect(photo?.type).toBe("shape");
        if (photo?.type === "shape") {
          expect(photo.style.opacity).toBe(1);
          // Brand colour: the stand-in changes with the kit.
          const teal = buildScene(template, kind, ratio, look({ colors: TEAL, hasLogo: variant.hasLogo }), {
            ...FULL,
            photo: null,
            badge: variant.withBadge ? FULL.badge : null,
          }).layers.find((layer) => layer.id === "photo");
          expect(teal?.type).toBe("shape");
          if (teal?.type === "shape") expect(teal.style.fill).not.toBe(photo.style.fill);
        }
      }
    }
  });

  it("takes every colour from the kit", () => {
    // Tints and shades of kit colours are fine, so instead of a fixed list
    // the scene is built with two unlike kits: any colour both builds share
    // was not derived from the kit, and only white and black may be that.
    for (const content of [FULL, { ...FULL, photo: null }, { ...FULL, badge: null }]) {
      const original = buildScene(template, kind, ratio, look(), content);
      const recoloured = buildScene(template, kind, ratio, look({ colors: TEAL }), content);
      expect(recoloured).not.toEqual(original);
      const before = coloursOf(original);
      const after = coloursOf(recoloured);
      for (const colour of [...before, ...after]) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
      const shared = new Set(after.filter((colour) => before.includes(colour)));
      for (const colour of shared) expect(["#ffffff", "#000000"], colour).toContain(colour);
    }
  });
});

describe("templates across ratios", () => {
  it.each(TEMPLATE_KEYS.flatMap((template) => KINDS.map((kind) => ({ template, kind }))))(
    "gives $template as a $kind frame the same layers in every ratio, laid out differently",
    ({ template, kind }) => {
      for (const variant of VARIANTS) {
        const scenes = RATIO_KEYS.map((ratio) => sceneFor(template, kind, ratio, variant));
        const [first, ...rest] = scenes.map(ids);
        for (const other of rest) expect(other).toEqual(first);
        const layouts = new Set(scenes.map((scene) => JSON.stringify(scene.layers.map(({ x, y, width, height }) => [x, y, width, height]))));
        expect(layouts.size).toBe(RATIO_KEYS.length);
      }
    },
  );

  it("puts the split photo beside the text when wide and above it when tall", () => {
    const parts = (ratio: Ratio) => {
      const scene = buildScene("split", "single", ratio, look(), FULL);
      const find = (id: string) => scene.layers.find((layer) => layer.id === id);
      return { photo: find("photo"), text: [find("headline"), find("subhead"), find("cta")] };
    };
    const wide = parts("1.91:1");
    for (const layer of wide.text) expect(layer!.x).toBeGreaterThanOrEqual(wide.photo!.x + wide.photo!.width);
    expect(wide.photo!.width).toBeLessThan(0.6);
    expect(wide.photo!.height).toBeGreaterThan(0.6);
    const tall = parts("9:16");
    for (const layer of tall.text) expect(layer!.y).toBeGreaterThanOrEqual(tall.photo!.y + tall.photo!.height);
    expect(tall.photo!.height).toBeLessThan(0.6);
    expect(tall.photo!.width).toBeGreaterThan(0.6);
  });

  it("draws a single carousel image as an announcement, and every template's slides as the carousel set", () => {
    for (const ratio of RATIO_KEYS) {
      expect(buildScene("carousel", "single", ratio, look(), FULL)).toEqual(buildScene("announcement", "single", ratio, look(), FULL));
      for (const kind of ["cover", "content", "closing"] as const) {
        for (const template of TEMPLATE_KEYS) {
          expect(buildScene(template, kind, ratio, look(), FULL)).toEqual(buildScene("carousel", kind, ratio, look(), FULL));
        }
      }
    }
  });
});

describe("text colours", () => {
  const headlineOf = (scene: Scene) => texts(scene).find((layer) => layer.slot === "headline");

  it("sets text on a photo in white", () => {
    expect(headlineOf(buildScene("photo-overlay", "single", "1:1", look(), FULL))?.style.color).toBe("#ffffff");
  });

  it("picks white or the kit's text colour, whichever reads better on solid colour", () => {
    const dark = buildScene("announcement", "single", "1:1", look(), FULL);
    expect(headlineOf(dark)?.style.color).toBe("#ffffff");
    const light = { ...DEFAULT_COLORS, primary: "#fde68a" };
    const pale = buildScene("announcement", "single", "1:1", look({ colors: light }), FULL);
    expect(headlineOf(pale)?.style.color).toBe(DEFAULT_COLORS.text);
    // With no photo, the overlay's text sits on the colour block instead.
    const block = buildScene("photo-overlay", "single", "1:1", look({ colors: light }), { ...FULL, photo: null });
    expect(headlineOf(block)?.style.color).toBe(DEFAULT_COLORS.text);
  });

  it("puts the button's label in a colour that reads on the accent", () => {
    const kit = { ...DEFAULT_COLORS, accent: "#facc15" };
    const scene = buildScene("announcement", "single", "4:5", look({ colors: kit }), FULL);
    expect(scene.layers.find((layer) => layer.id === "cta-button")).toMatchObject({ style: { fill: "#facc15" } });
    expect(texts(scene).find((layer) => layer.slot === "cta")?.style.color).toBe(DEFAULT_COLORS.text);
  });
});

describe("the quote", () => {
  it("adds the quote mark as its own layer and the attribution as the subhead", () => {
    const scene = buildScene("quote", "single", "1:1", look(), { ...FULL, headline: "Best fit I have ever had.", subhead: "Jamie, customer" });
    const mark = texts(scene).find((layer) => layer.id === "quote-mark");
    expect(mark?.slot).toBeUndefined();
    expect(mark?.text).toBe("“");
    expect(texts(scene).find((layer) => layer.slot === "headline")?.text).toBe("Best fit I have ever had.");
    expect(texts(scene).find((layer) => layer.slot === "subhead")?.text).toBe("Jamie, customer");
  });
});
