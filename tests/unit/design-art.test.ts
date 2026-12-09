import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors } from "@/lib/brand/defaults";
import { TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { artLook, BACKGROUND_WASH, designFingerprint, directArt, logoShows, mirrorScene, structuralIds, type ArtLook } from "@/lib/design/art";
import {
  ACCENT_ROLES,
  ART_COLORS,
  ArtDirection,
  COLOR_MODES,
  DECOR_STYLES,
  FONT_PAIRING_KEYS,
  FONT_PAIRINGS,
  LOGO_SPOTS,
  PHOTO_TREATMENTS,
} from "@/lib/design/art-schema";
import { contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import { composeScene, frameContent, frameText } from "@/lib/design/compose";
import { backdropColor, withScrims } from "@/lib/design/contrast";
import { labelEms } from "@/lib/design/designs/label-width";
import { DesignDoc, defaultDesign, readDesign } from "@/lib/design/document";
import { moveLayer, reorderLayer, resetFrame, setLayerColor, setLayerHidden, setPhoto, setTemplate, setText } from "@/lib/design/edits";
import { ELLIPSIS, type Measure } from "@/lib/design/fit";
import type { DesignInputs, PostCopy } from "@/lib/design/inputs";
import { nodeSpecs, prepareScene } from "@/lib/design/render";
import { readSnapshot, snapshotDesign, snapshotInputs } from "@/lib/review/snapshot";
import { RATIO_KEYS, RATIOS, SHAPE_KINDS, type Layer, type Ratio, type Scene, type ShapeLayer, type TextLayer } from "@/lib/design/scene";
import { buildScene, type FrameKind, type TemplateContent, type TemplateLook } from "@/lib/design/templates";
import { keepDesignRules } from "@/lib/design/layout/rules";

const POST_PHOTO = "0b8f1e52-7c4d-4a1b-9e3f-2d6c8a7b5e41";

function inputs(post: Partial<PostCopy> = {}, rest: Partial<DesignInputs> = {}): DesignInputs {
  return {
    post: {
      format: "single",
      language: "en",
      headline: "Spring sale on every bike",
      caption: "Every bike is 20% off until {{confirm:promo_end_date}}. Come in and ride one today!\n#bikes #sale",
      cta: "Shop now",
      slides: [],
      assetId: POST_PHOTO,
      ...post,
    },
    badge: "20% off",
    brand: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true },
    placeholder: (field) => `[${field}]`,
    ...rest,
  };
}

const CAROUSEL = inputs({
  format: "carousel",
  slides: [{ headline: "Spring is here" }, { headline: "Fitted for you", body: "We measure you before you ride." }, { headline: "Visit us", body: "Open every day." }],
});

describe("documents without art direction", () => {
  it("draw exactly as before", () => {
    const edited: DesignDoc = {
      ...defaultDesign("sticker"),
      text: { "0:cta": "Learn more with a quote" },
      frames: { "0:4:5": { layers: { headline: { x: 0.1 }, "blob-a": { hidden: true } }, order: ["dots"] } },
    };
    const scenes = {
      overlay: composeScene(defaultDesign("photo-overlay"), inputs(), 0, "1:1"),
      split: composeScene(defaultDesign("split"), inputs({ assetId: null }), 0, "1.91:1"),
      quote: composeScene(defaultDesign("quote"), inputs(), 0, "9:16"),
      sticker: composeScene(edited, inputs(), 0, "4:5"),
      spotlight: composeScene(defaultDesign("spotlight"), inputs(), 0, "9:16"),
      cover: composeScene(defaultDesign("carousel"), CAROUSEL, 0, "4:5"),
      closing: composeScene(defaultDesign("carousel"), CAROUSEL, 2, "1:1"),
    };
    expect(scenes).toMatchSnapshot();
  });
});

// Art direction on every template.

const PHOTO = "5b0f4c1e-2a6d-4f3b-9c8e-1d2e3f4a5b6c";
const BACKGROUND = "7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6";
const KINDS: FrameKind[] = ["single", "cover", "content", "closing"];
const LONG_CTA = "Learn more with a quote";

const CONTENT: TemplateContent = {
  headline: "Every bike in the shop is on sale this spring",
  subhead: "Twenty years of fitting riders to the right frame.",
  body: "Bring your old bike in and we will check it over for free while you shop.",
  cta: "Shop now",
  badge: "20% off",
  photo: PHOTO,
};

const TEAL: BrandColors = { primary: "#0f766e", secondary: "#a16207", accent: "#7c3aed", background: "#fefce8", text: "#1c1917" };
const PALE: BrandColors = { ...DEFAULT_COLORS, primary: "#fde68a" };
const KITS = [DEFAULT_COLORS, TEAL, PALE];

/** mulberry32: the same seed always gives the same numbers. */
function random(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(next: () => number, values: readonly T[]): T {
  return values[Math.floor(next() * values.length)] as T;
}

/** An art direction made of random choices, as a model might answer. */
function randomArt(seed: number): ArtDirection {
  const next = random(seed);
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const extras = Array.from({ length: Math.floor(next() * 7) }, () => {
    const width = round(0.05 + next() * 0.4);
    const height = round(0.05 + next() * 0.4);
    return {
      kind: pick(next, SHAPE_KINDS),
      color: pick(next, ART_COLORS),
      x: round(next() * (1 - width)),
      y: round(next() * (1 - height)),
      width,
      height,
      rotation: next() < 0.5 ? 0 : Math.round(next() * 60 - 30),
      opacity: round(0.2 + next() * 0.8),
    };
  });
  return ArtDirection.parse({
    mode: pick(next, COLOR_MODES),
    accent: pick(next, ACCENT_ROLES),
    fonts: pick(next, FONT_PAIRING_KEYS),
    decor: pick(next, DECOR_STYLES),
    seed: Math.floor(next() * 10000),
    mirror: next() < 0.5,
    photo: pick(next, PHOTO_TREATMENTS),
    logo: pick(next, LOGO_SPOTS),
    background: next() < 0.3 ? BACKGROUND : null,
    extras,
  });
}

/** Each colour mode on its own (with a few extras), then random directions. */
const ARTS: ArtDirection[] = [
  ...COLOR_MODES.map((mode, index) =>
    ArtDirection.parse({
      mode,
      decor: "geometric",
      extras: [
        { kind: "blob", color: "accent", x: 0.6, y: 0.6, width: 0.35, height: 0.3 },
        { kind: "ring", color: "primary", x: 0.02, y: 0.4, width: 0.2, height: 0.2, rotation: 15 },
        { kind: "dots", color: "white", x: 0.4 + index * 0.05, y: 0.02, width: 0.25, height: 0.12, opacity: 0.5 },
      ],
    }),
  ),
  ...[11, 23, 37, 41, 59, 73].map(randomArt),
];

const VARIANTS = [
  { photo: PHOTO, hasLogo: true, badge: CONTENT.badge },
  { photo: null, hasLogo: true, badge: null },
  { photo: PHOTO, hasLogo: false, badge: CONTENT.badge },
];

function look(colors: BrandColors = DEFAULT_COLORS, hasLogo = true): TemplateLook {
  return { colors, fonts: DEFAULT_FONTS, hasLogo };
}

/** A template frame with art direction, as composeScene builds it. */
function directed(template: TemplateKey, kind: FrameKind, ratio: Ratio, art: ArtDirection | undefined, options: { colors?: BrandColors; content?: Partial<TemplateContent>; hasLogo?: boolean } = {}) {
  const styled = artLook(look(options.colors, options.hasLogo ?? true), art);
  const built = buildScene(template, kind, ratio, styled, { ...CONTENT, ...options.content });
  return { ...directArt(built, art, { colors: styled.colors, hasLogo: styled.hasLogo }), built: art?.mirror ? mirrorScene(built) : built };
}

function overlaps(a: Box, b: Box): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 1e-7 && height > 1e-7;
}

type Box = { x: number; y: number; width: number; height: number };

/** The upright box a turned layer covers, worked out in pixels. */
function bounds(layer: Layer, ratio: Ratio): Box {
  const rotation = layer.type === "logo" ? 0 : (layer.style.rotation ?? 0);
  if (!rotation) return layer;
  const a = RATIOS[ratio].width / RATIOS[ratio].height;
  const radians = (rotation * Math.PI) / 180;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const dx = ((sx ?? 0) * layer.width * a) / 2;
    const dy = ((sy ?? 0) * layer.height) / 2;
    return [dx * Math.cos(radians) - dy * Math.sin(radians), dx * Math.sin(radians) + dy * Math.cos(radians)] as const;
  });
  const cx = (layer.x + layer.width / 2) * a;
  const cy = layer.y + layer.height / 2;
  const xs = corners.map(([x]) => (cx + x) / a);
  const ys = corners.map(([, y]) => cy + y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

function clearZone(logo: Layer, ratio: Ratio): Box {
  const pad = logo.height * 0.25;
  const padX = pad / (RATIOS[ratio].width / RATIOS[ratio].height);
  return { x: logo.x - padX, y: logo.y - pad, width: logo.width + 2 * padX, height: logo.height + 2 * pad };
}

const isExtra = (layer: Layer) => layer.id.startsWith("art-extra-");

/** Decoration that fills the canvas, sits flush with an edge, or is a radial gradient centred on its box's edge (it bleeds off there). */
function boxBound(layer: ShapeLayer, ratio: Ratio): boolean {
  const box = bounds(layer, ratio);
  const flush = box.x <= 0.01 || box.y <= 0.01 || box.x + box.width >= 0.99 || box.y + box.height >= 0.99;
  const center = layer.style.gradient?.type === "radial" ? layer.style.gradient.center : undefined;
  return flush || (center !== undefined && (center.x <= 0 || center.x >= 1 || center.y <= 0 || center.y >= 1));
}

const fullBleedBox = (box: Box) => box.x <= 0.01 && box.y <= 0.01 && box.x + box.width >= 0.99 && box.y + box.height >= 0.99;
const sameBox = (a: Box, b: Box) => [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].every((d) => Math.abs(d) < 1e-9);
const texts = (scene: Scene) => scene.layers.filter((layer): layer is TextLayer => layer.type === "text" && layer.text.trim() !== "");

/** What extras keep off: text, the button and badge (the offer's sticker too), the logo's clear space and each photo's middle. */
function keepOff(scene: Scene): Box[] {
  const areas: Box[] = [];
  const offer = scene.layers.some((layer) => layer.type === "text" && layer.slot === "badge");
  for (const layer of scene.layers) {
    if ((layer.type === "text" && layer.text.trim()) || /^(cta|badge)-/.test(layer.id) || (offer && layer.id === "sticker")) areas.push(bounds(layer, scene.ratio));
    if (layer.type === "logo") areas.push(clearZone(layer, scene.ratio));
    if (layer.type === "image" && layer.slot === "photo" && layer.assetId) {
      const box = bounds(layer, scene.ratio);
      areas.push({ x: box.x + box.width * 0.2, y: box.y + box.height * 0.2, width: box.width * 0.6, height: box.height * 0.6 });
    }
  }
  return areas;
}

const CASES = TEMPLATE_KEYS.flatMap((template) => KINDS.flatMap((kind) => RATIO_KEYS.map((ratio) => ({ template, kind, ratio }))));

describe.each(CASES)("art direction on $template as a $kind frame at $ratio", ({ template, kind, ratio }) => {
  const all = ARTS.flatMap((art, index) =>
    VARIANTS.map((variant) => ({
      art,
      variant,
      ...directed(template, kind, ratio, art, {
        colors: KITS[index % KITS.length],
        hasLogo: variant.hasLogo,
        content: { photo: variant.photo, badge: variant.badge },
      }),
    })),
  );

  it("keeps every layer on the canvas, with unique ids an edit can name", () => {
    for (const { scene } of all) {
      expect(new Set(scene.layers.map((layer) => layer.id)).size).toBe(scene.layers.length);
      for (const layer of scene.layers) {
        expect(layer.id).toMatch(/^[a-z0-9-]{1,40}$/);
        expect(layer.width).toBeGreaterThan(0);
        expect(layer.height).toBeGreaterThan(0);
        const box = isExtra(layer) ? bounds(layer, ratio) : layer;
        expect(box.x, layer.id).toBeGreaterThanOrEqual(-1e-7);
        expect(box.y, layer.id).toBeGreaterThanOrEqual(-1e-7);
        expect(box.x + box.width, layer.id).toBeLessThanOrEqual(1 + 1e-7);
        expect(box.y + box.height, layer.id).toBeLessThanOrEqual(1 + 1e-7);
      }
      // Text stays inside the safe margin, mirrored or widened.
      for (const layer of texts(scene)) {
        expect(layer.x, layer.id).toBeGreaterThanOrEqual(0.05 - 1e-7);
        expect(layer.x + layer.width, layer.id).toBeLessThanOrEqual(0.95 + 1e-7);
      }
    }
  });

  it("keeps extras off text, the button, the badge, the logo's clear space and the photo's subject, under all of them", () => {
    for (const { scene } of all) {
      const areas = keepOff(scene);
      const firstForeground = scene.layers.findIndex((layer) => layer.type === "text" || layer.type === "logo" || /^(cta|badge)-/.test(layer.id));
      scene.layers.forEach((layer, index) => {
        if (!isExtra(layer)) return;
        for (const area of areas) expect(overlaps(bounds(layer, ratio), area), layer.id).toBe(false);
        if (firstForeground >= 0) expect(index, layer.id).toBeLessThan(firstForeground);
      });
    }
  });

  it("keeps decoration out of the logo's clear space and draws nothing over the logo", () => {
    for (const { scene, warnings, built } of all) {
      const index = scene.layers.findIndex((layer) => layer.type === "logo");
      const logo = scene.layers[index];
      if (!logo) continue;
      const zone = clearZone(logo, ratio);
      const structural = structuralIds(scene);
      const ownLogo = find(built, "logo")!;
      scene.layers.forEach((layer, i) => {
        if (i === index) return;
        const box = bounds(layer, ratio);
        if (layer.type === "shape" && !structural.has(layer.id) && overlaps(box, zone)) {
          // Only decoration that would be spoilt by moving or cutting, left as the template drew it beside its own logo.
          expect(boxBound(layer, ratio), `${layer.id} in the clear space`).toBe(true);
          expect(sameBox(logo, ownLogo), `${layer.id} in the clear space of a moved logo`).toBe(true);
          expect(sameBox(layer, find(built, layer.id)!), `${layer.id} changed in the clear space`).toBe(true);
        }
        if (i > index) expect(overlaps(box, logo), `${layer.id} over the logo`).toBe(false);
      });
      expect(warnings).toEqual([]);
    }
  });

  it("never moves the logo onto the photo, or onto decoration it would have to spoil", () => {
    for (const { scene, built } of all) {
      const logo = find(scene, "logo");
      const ownLogo = find(built, "logo");
      if (!logo || !ownLogo || sameBox(logo, ownLogo)) continue;
      const zone = clearZone(logo, ratio);
      const structural = structuralIds(scene);
      for (const layer of scene.layers) {
        if (layer.slot === "photo" || layer.id === "photo-frame" || layer.id === "photo-shadow") expect(overlaps(bounds(layer, ratio), zone), layer.id).toBe(false);
        if (layer.type === "shape" && !structural.has(layer.id) && boxBound(layer, ratio)) expect(overlaps(bounds(layer, ratio), zone), layer.id).toBe(false);
      }
    }
  });

  it("keeps every text readable on what is behind it", () => {
    for (const { scene, art } of all) {
      const scrimmed = withScrims(scene);
      scene.layers.forEach((layer, index) => {
        if (layer.type !== "text" || !layer.text.trim()) return;
        const behind = backdropColor(scene, index);
        if (behind !== null) {
          expect(contrastRatio(layer.style.color, behind), `${layer.id} on ${behind} with ${JSON.stringify(art)}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        } else {
          // Over a photo or a generated background, whose tone is only known when drawn: the renderer's scrim steps in.
          expect(scrimmed.layers.some((scrim) => scrim.type === "shape" && scrim.scrimFor === layer.id), layer.id).toBe(true);
        }
      });
    }
  });

  it("mirrors and mirrors back to the same scene", () => {
    for (const { scene } of all.slice(0, 6)) {
      const twice = mirrorScene(mirrorScene(scene));
      expect(twice.layers.map((layer) => layer.id)).toEqual(scene.layers.map((layer) => layer.id));
      twice.layers.forEach((layer, i) => {
        const before = scene.layers[i]!;
        expect(layer.x).toBeCloseTo(before.x, 8);
        expect({ ...layer, x: 0 }).toEqual({ ...before, x: 0 });
      });
      const once = mirrorScene(scene);
      once.layers.forEach((layer, i) => {
        const before = scene.layers[i]!;
        expect(layer.x + layer.width / 2).toBeCloseTo(1 - (before.x + before.width / 2), 8);
        if (layer.type === "text" && before.type === "text" && before.style.align !== "center") expect(layer.style.align).not.toBe(before.style.align);
      });
    }
  });

  it("never cuts a long call to action short", () => {
    const measure: Measure = (value, font) => Array.from(value).length * font.size * 0.56;
    for (const art of [undefined, ...ARTS.slice(0, 5)]) {
      const { scene } = directed(template, kind, ratio, art, { content: { cta: LONG_CTA } });
      const prepared = prepareScene(scene, measure);
      const cta = texts(scene).find((layer) => layer.slot === "cta");
      if (!cta) continue;
      const fit = prepared.text[cta.id]!;
      expect(fit.truncated).toBe(false);
      // Long for a button, but within what the writer is asked for: it fits by its floor, so it is never reported.
      expect(fit.overflow).toBe(false);
      expect(fit.lines.join(" ")).toBe(LONG_CTA);
      expect(fit.lines.join("")).not.toContain(ELLIPSIS);
    }
  });
});

// Each part of art direction on its own.

const art = (choices: Record<string, unknown> = {}) => ArtDirection.parse(choices);
const find = (scene: Scene, id: string) => scene.layers.find((layer) => layer.id === id);

describe("the look a template is built with", () => {
  it("is the kit itself without art direction", () => {
    const kit = look();
    expect(artLook(kit)).toBe(kit);
    expect(artLook(kit, art())).toEqual(kit);
  });

  it("keeps text readable on the page in every mode and with every accent", () => {
    for (const colors of [...KITS, { ...DEFAULT_COLORS, primary: "#808080" }, { ...TEAL, primary: "#ffffff" }]) {
      for (const mode of COLOR_MODES) {
        for (const accent of ACCENT_ROLES) {
          const styled = artLook(look(colors), art({ mode, accent })).colors;
          for (const colour of Object.values(styled)) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
          expect(contrastRatio(styled.text, styled.background), `${mode} ${accent} ${colors.primary}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        }
      }
    }
  });

  it("makes a deep page in dark mode, the primary the page in brand mode, and a soft tint in tint mode", () => {
    for (const colors of KITS) {
      const dark = artLook(look(colors), art({ mode: "dark" })).colors;
      expect(relativeLuminance(dark.background)).toBeLessThan(0.05);
      expect(relativeLuminance(dark.text)).toBeGreaterThan(0.5);
      expect(contrastRatio("#ffffff", dark.primary)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      expect(artLook(look(colors), art({ mode: "brand" })).colors.background).toBe(colors.primary);
      const tint = artLook(look(colors), art({ mode: "tint" })).colors.background;
      expect(tint).toBe(mix(colors.primary, "#ffffff", 0.88));
      expect(relativeLuminance(tint)).toBeGreaterThan(0.6);
    }
  });

  it("swaps the accent with the colour chosen to play it", () => {
    const secondary = artLook(look(TEAL), art({ accent: "secondary" })).colors;
    expect(secondary).toMatchObject({ accent: TEAL.secondary, secondary: TEAL.accent, primary: TEAL.primary });
    const primary = artLook(look(DEFAULT_COLORS), art({ accent: "primary" })).colors;
    expect(primary).toMatchObject({ accent: DEFAULT_COLORS.primary, primary: DEFAULT_COLORS.accent });
  });

  it("keeps the kit's accent when the chosen one would vanish into the page", () => {
    // Dark mode on the default kit: a navy button on a near-black page would not show.
    const styled = artLook(look(DEFAULT_COLORS), art({ mode: "dark", accent: "primary" })).colors;
    expect(styled.accent).toBe(DEFAULT_COLORS.accent);
    expect(contrastRatio(styled.accent, styled.background)).toBeGreaterThanOrEqual(1.5);
    for (const colors of KITS) {
      for (const mode of COLOR_MODES) {
        // A swap never leaves the button fainter than 1.5:1 unless the kit's own accent already is.
        const own = artLook(look(colors), art({ mode })).colors;
        const floor = Math.min(1.5, contrastRatio(own.accent, own.background));
        for (const accent of ACCENT_ROLES) {
          const chosen = artLook(look(colors), art({ mode, accent })).colors;
          expect(contrastRatio(chosen.accent, chosen.background), `${mode} ${accent}`).toBeGreaterThanOrEqual(floor - 1e-9);
        }
      }
    }
  });

  it("never builds a page that hides the logo, when the logo's tone is known", () => {
    // The page only: a template that sets its logo on a field of brand colour (announcement on the primary) is drawn as it is in every mode.
    const DARK_PAGE = { ...DEFAULT_COLORS, background: "#101010", text: "#f5f5f5" };
    const PALE_PRIMARY = { ...TEAL, primary: "#f5f5f5" };
    for (const colors of [...KITS, DARK_PAGE, PALE_PRIMARY]) {
      for (const mode of COLOR_MODES) {
        for (const accent of ACCENT_ROLES) {
          const choices = art({ mode, accent });
          const plain = artLook(look(colors), choices).colors;
          const dark = artLook({ ...look(colors), logoTone: "dark" }, choices).colors;
          const light = artLook({ ...look(colors), logoTone: "light" }, choices).colors;
          expect(contrastRatio("#222222", dark.background), `dark logo ${mode} ${accent} ${colors.primary}`).toBeGreaterThanOrEqual(3);
          expect(contrastRatio("#eeeeee", light.background), `light logo ${mode} ${accent} ${colors.primary}`).toBeGreaterThanOrEqual(3);
          for (const styled of [dark, light]) expect(contrastRatio(styled.text, styled.background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
          // A page that already shows it is kept, as is the page for a colourful logo, an unknown one, or none.
          const shows = (tone: "dark" | "light") => logoShows({ ...look(colors), logoTone: tone }, mode, accent);
          if (shows("dark")) expect(dark).toEqual(plain);
          if (shows("light")) expect(light).toEqual(plain);
          for (const logoTone of ["colorful", null, undefined] as const) expect(artLook({ ...look(colors), logoTone }, choices).colors).toEqual(plain);
          expect(artLook({ ...look(colors, false), logoTone: "dark" }, choices).colors).toEqual(plain);
        }
      }
    }
    // A navy wordmark: dark mode gives way to the tint, while a light page stays as chosen.
    const navy: ArtLook = { ...look(), logoTone: "dark" };
    expect(logoShows(navy, "dark")).toBe(false);
    expect(logoShows(navy, "tint")).toBe(true);
    expect(logoShows({ ...navy, hasLogo: false }, "dark")).toBe(true);
    expect(artLook(navy, art({ mode: "dark" })).colors).toEqual(artLook(look(), art({ mode: "tint" })).colors);
    expect(artLook(navy, art({ mode: "light" })).colors).toEqual(artLook(look(), art({ mode: "light" })).colors);
    // A white logo on the default light page goes dark.
    expect(artLook({ ...look(), logoTone: "light" }, art({ mode: "light" })).colors).toEqual(artLook(look(), art({ mode: "dark" })).colors);
  });

  it("takes the logo's tone from the brand the design is drawn for", () => {
    const brand: ArtLook = { ...inputs().brand, logoTone: "dark" };
    const doc: DesignDoc = { ...defaultDesign("split"), art: art({ mode: "dark" }) };
    const tinted = composeScene({ ...doc, art: art({ mode: "tint" }) }, inputs(), 0, "1:1");
    expect(composeScene(doc, inputs({}, { brand }), 0, "1:1")).toEqual(tinted);
    expect(composeScene(doc, inputs(), 0, "1:1").background).not.toBe(tinted.background);
    // Older designs are drawn with the kit as it is, whatever the logo.
    expect(composeScene(defaultDesign("announcement"), inputs({}, { brand }), 0, "1:1")).toEqual(composeScene(defaultDesign("announcement"), inputs(), 0, "1:1"));
  });

  it("sets the chosen font pairing, or keeps the kit's fonts", () => {
    for (const key of FONT_PAIRING_KEYS) {
      const pair = FONT_PAIRINGS[key];
      expect(artLook(look(), art({ fonts: key })).fonts).toEqual(pair ? { heading: pair.heading, body: pair.body } : DEFAULT_FONTS);
    }
    const scene = composeScene({ ...defaultDesign("announcement"), art: art({ fonts: "editorial" }) }, inputs(), 0, "1:1");
    expect(find(scene, "headline")).toMatchObject({ style: { font: "fraunces" } });
    expect(find(scene, "subhead")).toMatchObject({ style: { font: "noto-sans-kr" } });
  });
});

describe("decoration", () => {
  const extras = [{ kind: "blob", color: "accent", x: 0.7, y: 0.4, width: 0.2, height: 0.2 }];

  it("goes, extras too, with none", () => {
    for (const template of TEMPLATE_KEYS) {
      for (const ratio of RATIO_KEYS) {
        const { scene } = directed(template, "single", ratio, art({ decor: "none", extras }));
        const structural = structuralIds(scene);
        for (const layer of scene.layers) expect(structural.has(layer.id), `${template} ${ratio} ${layer.id}`).toBe(true);
        expect(scene.layers.some(isExtra)).toBe(false);
        // Text, the button and the badge stay.
        const plain = buildScene(template, "single", ratio, look(), CONTENT);
        expect(texts(scene).map((layer) => layer.id)).toEqual(texts(plain).map((layer) => layer.id));
      }
    }
  });

  it("keeps the quieter part with minimal: no patterns or bare starbursts", () => {
    for (const template of TEMPLATE_KEYS) {
      const { scene } = directed(template, "single", "4:5", art({ decor: "minimal" }));
      const structural = structuralIds(scene);
      for (const layer of scene.layers) {
        if (layer.type !== "shape" || structural.has(layer.id)) continue;
        expect(["dots", "lines", "grid", "burst"], `${template} ${layer.id}`).not.toContain(layer.style.kind ?? "rect");
      }
    }
    // Decoration that is a backdrop for text stays whatever the style: offer-badge's sticker carries the offer.
    expect(find(directed("offer-badge", "single", "1:1", art({ decor: "none" })).scene, "sticker")).toBeDefined();
  });

  it("varies blobs and patterns by the seed, the same way every time", () => {
    const blobs = (seed: number) =>
      directed("sticker", "single", "1:1", art({ decor: "bold", seed })).scene.layers.flatMap((layer) =>
        layer.type === "shape" && layer.style.kind === "blob" ? [layer.style.seed] : [],
      );
    expect(blobs(5)).toEqual(blobs(5));
    expect(blobs(5)).not.toEqual(blobs(6));
    expect(blobs(0)).toEqual(buildScene("sticker", "single", "1:1", look(), CONTENT).layers.flatMap((layer) => (layer.type === "shape" && layer.style.kind === "blob" ? [layer.style.seed] : [])));
  });
});

describe("the logo", () => {
  it("moves to the chosen corner when it is clear, aligned to it", () => {
    const { scene } = directed("announcement", "single", "1:1", art({ logo: "bottom-right", decor: "bold" }));
    const logo = find(scene, "logo");
    expect(logo).toMatchObject({ x: 0.95 - 0.16, y: 0.95 - 0.06, style: { align: "right" } });
    // The dots that sat in that corner were cut back out of its clear space, from the side facing the logo.
    const zone = clearZone(logo!, "1:1");
    const before = find(buildScene("announcement", "single", "1:1", look(), CONTENT), "dots")!;
    const dots = find(scene, "dots")!;
    expect(overlaps(bounds(dots, "1:1"), zone)).toBe(false);
    expect(dots).toMatchObject({ x: before.x, y: before.y, width: before.width });
    expect(dots.height).toBeLessThan(before.height);
  });

  it("keeps 10% from the top and bottom of a story", () => {
    const top = find(directed("announcement", "single", "9:16", art({ logo: "top-right", decor: "none" })).scene, "logo")!;
    expect(top.y).toBeCloseTo(0.1, 9);
    expect(top.x + top.width).toBeCloseTo(0.95, 9);
    const bottom = find(directed("announcement", "single", "9:16", art({ logo: "bottom-right", decor: "none" })).scene, "logo")!;
    expect(bottom.y + bottom.height).toBeCloseTo(0.9, 9);
    expect(bottom.x + bottom.width).toBeCloseTo(0.95, 9);
  });

  it("stays where the template put it when the corner is taken", () => {
    // photo-overlay keeps its starburst badge top right.
    const template = find(buildScene("photo-overlay", "single", "1:1", look(), CONTENT), "logo");
    expect(find(directed("photo-overlay", "single", "1:1", art({ logo: "top-right" })).scene, "logo")).toEqual(template);
  });

  it("is never put on the photo, its frame or the colour standing in for it", () => {
    // Corners that are on the photo: split's capsule and top frame, editorial's and spotlight's photo, sticker's polaroid.
    const onPhoto = [
      ["split", "1:1", "top-left"],
      ["split", "1:1", "bottom-left"],
      ["split", "4:5", "top-left"],
      ["split", "9:16", "top-left"],
      ["editorial", "1:1", "top-right"],
      ["editorial", "1.91:1", "bottom-right"],
      ["spotlight", "1:1", "top-right"],
      ["sticker", "1:1", "top-right"],
      ["sticker", "9:16", "top-right"],
      ["photo-overlay", "4:5", "bottom-right"],
    ] as const;
    for (const [template, ratio, logo] of onPhoto) {
      for (const photo of [PHOTO, null]) {
        const own = find(buildScene(template, "single", ratio, look(), { ...CONTENT, photo }), "logo");
        const { scene } = directed(template, "single", ratio, art({ logo, decor: "none" }), { content: { photo } });
        expect(find(scene, "logo"), `${template} ${ratio} ${logo} ${photo ? "photo" : "no photo"}`).toEqual(own);
      }
    }
  });

  it("gets its clear space back from decoration that can move", () => {
    const built = buildScene("announcement", "single", "1:1", look(), CONTENT);
    const logo = find(built, "logo")!;
    const zone = clearZone(logo, "1:1");
    // A blob of the template's crowding the logo, clear of every canvas edge.
    const crowd: ShapeLayer = { id: "crowd", type: "shape", x: 0.12, y: 0.09, width: 0.12, height: 0.1, style: { fill: "#ff0000", radius: 0, opacity: 1, kind: "blob", seed: 3 } };
    expect(overlaps(crowd, zone)).toBe(true);
    const at = built.layers.indexOf(logo);
    const crowded = { ...built, layers: [...built.layers.slice(0, at), crowd, ...built.layers.slice(at)] };
    const moved = find(directArt(crowded, art({ decor: "bold" }), { colors: look().colors, hasLogo: true }).scene, "crowd");
    expect(moved).toBeDefined();
    expect(overlaps(bounds(moved!, "1:1"), zone)).toBe(false);
    // Without art direction the design is as it was.
    expect(find(directArt(crowded, undefined, { colors: look().colors, hasLogo: true }).scene, "crowd")).toEqual(crowd);
  });

  it("leaves decoration that bleeds off an edge as the template drew it beside its own logo", () => {
    // sticker's corner blob sits under its logo; announcement's disc, ring and glow bleed off a story's edge beside it.
    for (const [template, ratio, ids] of [
      ["sticker", "1:1", ["blob-a"]],
      ["announcement", "9:16", ["glow", "orb", "ring"]],
    ] as const) {
      const built = buildScene(template, "single", ratio, look(), CONTENT);
      const { scene } = directed(template, "single", ratio, art({ decor: "bold" }));
      for (const id of ids) {
        expect(overlaps(bounds(find(built, id)!, ratio), clearZone(find(built, "logo")!, ratio)), id).toBe(true);
        expect(sameBox(find(scene, id)!, find(built, id)!), id).toBe(true);
      }
    }
  });

  it("never cuts, moves or shrinks decoration that fills the canvas or bleeds off an edge, wherever the logo goes", () => {
    for (const template of ["offer-badge", "announcement", "offer-poster", "sticker"] as const) {
      for (const ratio of RATIO_KEYS) {
        for (const logo of LOGO_SPOTS) {
          for (const decor of ["geometric", "organic", "bold"] as const) {
            const choices = art({ logo, decor });
            const withLogo = directed(template, "single", ratio, choices).scene;
            const without = directed(template, "single", ratio, choices, { hasLogo: false }).scene;
            const structural = structuralIds(without);
            for (const layer of without.layers) {
              if (layer.type !== "shape" || structural.has(layer.id) || isExtra(layer) || !boxBound(layer, ratio)) continue;
              const kept = find(withLogo, layer.id);
              expect(kept, `${template} ${ratio} ${logo} ${decor} ${layer.id}`).toBeDefined();
              expect(sameBox(kept!, layer), `${template} ${ratio} ${logo} ${decor} ${layer.id}`).toBe(true);
            }
          }
        }
      }
    }
  });

  it("leaves a dot texture that fills the canvas whole rather than cut it to a band", () => {
    // offer-badge's dot pattern fills the canvas, logo corner included: the logo stays in its own place on it.
    for (const logo of LOGO_SPOTS) {
      const { scene } = directed("offer-badge", "single", "1:1", art({ decor: "bold", logo }));
      expect(find(scene, "pattern"), logo).toMatchObject({ x: 0, y: 0, width: 1, height: 1 });
      expect(find(scene, "logo"), logo).toEqual(find(buildScene("offer-badge", "single", "1:1", look(), CONTENT), "logo"));
    }
    // With quieter decoration the pattern is gone, and the logo is free to move.
    expect(find(directed("offer-badge", "single", "1:1", art({ decor: "minimal", logo: "top-left" })).scene, "logo")).toMatchObject({ x: 0.05, y: 0.05 });
  });
});

describe("photos", () => {
  it("get a wash right above them for each treatment, and none when natural", () => {
    const paints = { warm: "soft-light", cool: "soft-light", soft: "soft-light", duotone: "multiply" } as const;
    for (const [photo, blend] of Object.entries(paints)) {
      for (const template of ["photo-overlay", "split", "editorial", "spotlight", "sticker"] as const) {
        const styled = artLook(look(), art({ photo }));
        const { scene } = directed(template, "single", "1:1", art({ photo }));
        const index = scene.layers.findIndex((layer) => layer.id === "photo");
        const image = scene.layers[index]!;
        const wash = scene.layers[index + 1]!;
        expect(wash).toMatchObject({ id: "photo-wash", type: "shape", x: image.x, y: image.y, width: image.width, height: image.height, style: { blend } });
        if (image.type === "image" && wash.type === "shape") {
          expect(wash.style.radius).toBe(image.style.radius ?? 0);
          expect(wash.style.rotation).toBe(image.style.rotation);
        }
        if (photo === "duotone" && wash.type === "shape") expect(wash.style.fill).toBe(styled.colors.primary);
      }
    }
    expect(find(directed("split", "single", "1:1", art({ photo: "natural" })).scene, "photo-wash")).toBeUndefined();
    // No photo, no wash over its stand-in.
    expect(find(directed("split", "single", "1:1", art({ photo: "warm" }), { content: { photo: null } }).scene, "photo-wash")).toBeUndefined();
  });

  it("draw no wash when the photo did not load", () => {
    const { scene } = directed("split", "single", "1:1", art({ photo: "cool" }));
    const measure: Measure = (value, font) => value.length * font.size * 0.5;
    const ids = (photos: Record<string, ImageBitmap>) => nodeSpecs(prepareScene(scene, measure), { photos, logo: null }).map((spec) => spec.id);
    expect(ids({})).not.toContain("photo-wash");
    expect(ids({})).not.toContain("photo");
    const loaded = ids({ [PHOTO]: { width: 400, height: 300 } as ImageBitmap });
    expect(loaded.indexOf("photo-wash")).toBe(loaded.indexOf("photo") + 1);
  });

  it("keep their wash on them after a person moves or hides them", () => {
    const doc: DesignDoc = { ...defaultDesign("split"), art: art({ photo: "warm" }) };
    const moved = composeScene({ ...doc, frames: { "0:1:1": { layers: { photo: { x: 0.1, width: 0.3 } } } } }, inputs(), 0, "1:1");
    expect(find(moved, "photo-wash")).toMatchObject({ x: 0.1, width: 0.3, y: find(moved, "photo")!.y });
    const hidden = composeScene({ ...doc, frames: { "0:1:1": { layers: { photo: { hidden: true } } } } }, inputs(), 0, "1:1");
    expect(find(hidden, "photo-wash")).toBeUndefined();
  });

  it("are cropped around their subject where its place is known", () => {
    const focus = { [POST_PHOTO]: { x: 0.2, y: 1.4 } };
    for (const doc of [defaultDesign("split"), { ...defaultDesign("split"), art: art() }]) {
      const scene = composeScene(doc, inputs({}, { photoFocus: focus }), 0, "1:1");
      expect(find(scene, "photo")).toMatchObject({ type: "image", style: { focus: { x: 0.2, y: 1 } } });
    }
    expect(find(composeScene(defaultDesign("split"), inputs(), 0, "1:1"), "photo")).toMatchObject({ style: { focus: { x: 0.5, y: 0.5 } } });
  });
});

describe("a generated background", () => {
  it("goes under everything with the page colour washed over it, in place of the page shapes", () => {
    const { scene } = directed("announcement", "single", "1:1", art({ background: BACKGROUND }));
    expect(scene.layers[0]).toMatchObject({ id: "art-background", type: "image", x: 0, y: 0, width: 1, height: 1, assetId: BACKGROUND, style: { fit: "cover" } });
    expect(scene.layers[1]).toMatchObject({ id: "art-background-wash", type: "shape", x: 0, y: 0, width: 1, height: 1, style: { fill: scene.background, opacity: BACKGROUND_WASH } });
    expect(BACKGROUND_WASH).toBeGreaterThanOrEqual(0.55);
    expect(BACKGROUND_WASH).toBeLessThanOrEqual(0.7);
    // The template's opaque full-bleed page would hide it.
    expect(find(scene, "background")).toBeUndefined();
  });

  it("turns a missing photo's full-bleed stand-in into the wash", () => {
    const { scene } = directed("photo-overlay", "single", "1:1", art({ background: BACKGROUND }), { content: { photo: null } });
    expect(scene.layers[0]?.id).toBe("art-background");
    expect(scene.layers[1]).toMatchObject({ id: "photo", slot: "photo", style: { opacity: BACKGROUND_WASH } });
    expect(find(scene, "art-background-wash")).toBeUndefined();
  });

  it("is left out under a full-bleed photo", () => {
    expect(find(directed("photo-overlay", "single", "1:1", art({ background: BACKGROUND })).scene, "art-background")).toBeUndefined();
  });

  it("draws nothing, and fails nothing, when its image is not there", () => {
    const { scene } = directed("quote", "single", "4:5", art({ background: BACKGROUND, photo: "duotone" }));
    const measure: Measure = (value, font) => value.length * font.size * 0.5;
    const ids = (photos: Record<string, ImageBitmap>) => nodeSpecs(prepareScene(scene, measure), { photos, logo: null }).map((spec) => spec.id);
    expect(ids({})).not.toContain("art-background");
    expect(ids({})).not.toContain("art-background-wash");
    expect(ids({ [BACKGROUND]: { width: 1080, height: 1350 } as ImageBitmap }).slice(1, 3)).toEqual(["art-background", "art-background-wash"]);
  });

  it("stays washed after a person's edits, and its wash goes with it", () => {
    const doc: DesignDoc = { ...defaultDesign("quote"), art: art({ background: BACKGROUND }) };
    const scene = composeScene(doc, inputs(), 0, "1:1");
    expect(scene.layers.slice(0, 2).map((layer) => layer.id)).toEqual(["art-background", "art-background-wash"]);
    const hidden = composeScene(setLayerHidden(doc, 0, "1:1", "art-background", true), inputs(), 0, "1:1");
    expect(hidden.layers.map((layer) => layer.id)).not.toContain("art-background-wash");
  });
});

describe("the button", () => {
  const label = (scene: Scene) => texts(scene).find((layer) => layer.slot === "cta")!;

  it("grows to fit a long label at its starting size, from the side it is anchored to", () => {
    const before = buildScene("announcement", "single", "1:1", look(), { ...CONTENT, cta: LONG_CTA });
    const { scene } = directed("announcement", "single", "1:1", art(), { content: { cta: LONG_CTA } });
    const [was, now] = [find(before, "cta-button")!, find(scene, "cta-button")!];
    expect(now.x).toBe(was.x);
    expect(now.width).toBeGreaterThan(was.width);
    expect(label(scene).width).toBeGreaterThanOrEqual(labelEms(LONG_CTA) * label(scene).style.size);
    expect(label(scene).x - now.x).toBeCloseTo(label(before).x - was.x, 9);
    // Mirrored, it is anchored on the right and grows to the left.
    const mirrored = directed("announcement", "single", "1:1", art({ mirror: true }), { content: { cta: LONG_CTA } }).scene;
    const button = find(mirrored, "cta-button")!;
    expect(button.x + button.width).toBeCloseTo(1 - was.x, 9);
    expect(button.width).toBeCloseTo(now.width, 9);
  });

  it("keeps the edge it shares with the copy above it, growing into the free side of the column", () => {
    let shared = 0;
    for (const template of TEMPLATE_KEYS) {
      for (const ratio of RATIO_KEYS) {
        for (const mirror of [false, true]) {
          const { scene, built } = directed(template, "single", ratio, art({ mirror, decor: "none" }), { content: { cta: LONG_CTA } });
          const [was, now] = [find(built, "cta-button"), find(scene, "cta-button")];
          if (!was || !now) continue;
          const where = `${template} ${ratio}${mirror ? " mirrored" : ""}`;
          const copy = texts(built).filter((layer) => layer.slot === "headline" || layer.slot === "subhead" || layer.slot === "body");
          if (copy.some((layer) => layer.style.align === "left" && Math.abs(layer.x - was.x) < 0.005)) {
            shared += 1;
            expect(now.x, where).toBeCloseTo(was.x, 9);
          } else if (copy.some((layer) => layer.style.align === "right" && Math.abs(layer.x + layer.width - (was.x + was.width)) < 0.005)) {
            shared += 1;
            expect(now.x + now.width, where).toBeCloseTo(was.x + was.width, 9);
          }
          for (const photo of scene.layers.filter((layer) => layer.slot === "photo" && !fullBleedBox(layer))) {
            if (!overlaps(was, photo)) expect(overlaps(now, photo), `${where} onto the photo`).toBe(false);
          }
        }
      }
    }
    expect(shared).toBeGreaterThan(20);
    // split's copy column sits beside the photo: its button grows away from it, mirrored or not.
    const before = find(buildScene("split", "single", "1:1", look(), { ...CONTENT, cta: LONG_CTA }), "cta-button")!;
    const grown = find(directed("split", "single", "1:1", art(), { content: { cta: LONG_CTA } }).scene, "cta-button")!;
    expect(grown.x).toBe(before.x);
    expect(grown.width).toBeGreaterThan(before.width);
    const mirrored = find(directed("split", "single", "1:1", art({ mirror: true }), { content: { cta: LONG_CTA } }).scene, "cta-button")!;
    expect(mirrored.x + mirrored.width).toBeCloseTo(1 - before.x, 9);
    expect(mirrored.width).toBeCloseTo(grown.width, 9);
  });

  it("stops at the safe margin and at other text, and carries the parts at its ends", () => {
    const long = "Book your free fitting with our team today";
    for (const template of TEMPLATE_KEYS) {
      for (const ratio of RATIO_KEYS) {
        const { scene } = directed(template, "single", ratio, art(), { content: { cta: long } });
        const button = find(scene, "cta-button") ?? label(scene);
        expect(button.x).toBeGreaterThanOrEqual(0.05 - 1e-9);
        expect(button.x + button.width).toBeLessThanOrEqual(0.95 + 1e-9);
        for (const other of texts(scene)) if (other.slot !== "cta") expect(overlaps(button, other), `${template} ${ratio} ${other.id}`).toBe(false);
      }
    }
    const before = buildScene("photo-overlay", "single", "1:1", look(), { ...CONTENT, cta: LONG_CTA });
    const { scene } = directed("photo-overlay", "single", "1:1", art(), { content: { cta: LONG_CTA } });
    const grew = find(scene, "cta-button")!.width - find(before, "cta-button")!.width;
    expect(grew).toBeGreaterThan(0);
    expect(find(scene, "cta-dot")!.x).toBeCloseTo(find(before, "cta-dot")!.x + grew, 9);
  });

  it("is drawn as the template drew it without art direction", () => {
    for (const template of TEMPLATE_KEYS) {
      const doc = { ...defaultDesign(template), text: { "0:cta": LONG_CTA } };
      const scene = composeScene(doc, inputs(), 0, "4:5");
      const plain = keepDesignRules(buildScene(template, "single", "4:5", inputs().brand, frameContent(doc, inputs(), 0)));
      expect(scene).toEqual({ ...plain, language: "en" });
    }
  });
});

describe("the design fingerprint", () => {
  const base = art({
    mode: "tint",
    extras: [
      { kind: "blob", color: "accent", x: 0.61, y: 0.62, width: 0.3, height: 0.3 },
      { kind: "ring", color: "primary", x: 0.05, y: 0.4, width: 0.2, height: 0.2 },
    ],
  });

  it("is 16 hex characters, the same every time", () => {
    expect(designFingerprint("split", base)).toMatch(/^[0-9a-f]{16}$/);
    expect(designFingerprint("split", base)).toBe(designFingerprint("split", structuredClone(base)));
    // Fixed, so a stored fingerprint keeps matching after a release.
    expect(designFingerprint("split", art())).toBe(designFingerprint("split", art()));
    expect(designFingerprint("split", art())).toMatchInlineSnapshot(`"ad9a7cb1488b049a"`);
  });

  it("changes with every choice that changes the look", () => {
    const variants: ArtDirection[] = [
      base,
      { ...base, mode: "dark" },
      { ...base, accent: "secondary" },
      { ...base, fonts: "bold" },
      { ...base, decor: "organic" },
      { ...base, mirror: true },
      { ...base, photo: "cool" },
      { ...base, logo: "bottom-left" },
      { ...base, background: BACKGROUND },
      { ...base, extras: base.extras.slice(1) },
      { ...base, extras: [{ ...base.extras[0]!, kind: "ellipse" }, base.extras[1]!] },
      { ...base, extras: [{ ...base.extras[0]!, x: 0.2 }, base.extras[1]!] },
    ];
    const prints = variants.map((variant) => designFingerprint("split", variant));
    expect(new Set(prints).size).toBe(variants.length);
    expect(designFingerprint("quote", base)).not.toBe(prints[0]);
  });

  it("ignores the seed, the extras' colours and order, and nudges too small to see", () => {
    const same = [
      { ...base, seed: 4321 },
      { ...base, extras: [...base.extras].reverse() },
      { ...base, extras: [{ ...base.extras[0]!, color: "white" as const, x: 0.62 }, base.extras[1]!] },
    ];
    for (const variant of same) expect(designFingerprint("split", variant)).toBe(designFingerprint("split", base));
  });
});

describe("stored documents", () => {
  it("keep art direction, and older ones still read", () => {
    const stored = { version: 1, template: "split", text: {}, frames: {}, art: { mode: "dark", extras: [{ kind: "dots", color: "white", x: 0.1, y: 0.1, width: 0.2, height: 0.1 }] } };
    const parsed = DesignDoc.parse(stored);
    expect(parsed.art).toMatchObject({ mode: "dark", decor: "minimal", extras: [{ kind: "dots", rotation: 0, opacity: 1 }] });
    expect(DesignDoc.parse({ version: 1, template: "split" }).art).toBeUndefined();
    expect(readDesign({ ...stored, art: { mode: "neon" } }, "quote").template).toBe("quote");
    expect(DesignDoc.safeParse({ ...stored, other: true }).success).toBe(false);
  });

  it("keep art direction through every edit a person makes", () => {
    const doc: DesignDoc = { ...defaultDesign("sticker"), art: randomArt(7) };
    const edits = [
      setText(doc, 0, "headline", "Typed"),
      moveLayer(doc, 0, "1:1", "headline", { x: 0.1, y: 0.1, width: 0.5, height: 0.2 }),
      setLayerColor(doc, 0, "1:1", "headline", "accent"),
      setLayerHidden(doc, 0, "1:1", "art-extra-0", true),
      reorderLayer(doc, 0, "1:1", "headline", "back", ["dots", "headline"]),
      setPhoto(doc, null),
      setTemplate(doc, "quote"),
      resetFrame(setLayerHidden(doc, 0, "1:1", "dots", true), 0, "1:1"),
    ];
    for (const edited of edits) {
      expect(edited.art).toEqual(doc.art);
      expect(DesignDoc.parse(JSON.parse(JSON.stringify(edited)))).toEqual(edited);
    }
  });

  it("keep what art direction added in its place when a person reorders layers", () => {
    const doc: DesignDoc = {
      ...defaultDesign("split"),
      art: art({ photo: "warm", background: BACKGROUND, decor: "bold", extras: [{ kind: "rect", color: "accent", x: 0.6, y: 0.05, width: 0.08, height: 0.08 }] }),
    };
    const check = (scene: Scene) => {
      const at = (id: string) => scene.layers.findIndex((layer) => layer.id === id);
      const firstText = scene.layers.findIndex((layer) => layer.type === "text");
      expect(at("art-background")).toBe(0);
      expect(at("art-background-wash")).toBe(1);
      expect(at("photo-wash")).toBe(at("photo") + 1);
      expect(at("art-extra-0")).toBeGreaterThan(0);
      expect(at("art-extra-0")).toBeLessThan(firstText);
    };
    check(composeScene(doc, inputs(), 0, "1:1"));
    // The editor stores the order of the layers a person can pick, which leaves the washes out.
    const pickable = composeScene(doc, inputs(), 0, "1:1").layers.filter((layer) => !layer.id.endsWith("-wash")).map((layer) => layer.id);
    check(composeScene(reorderLayer(doc, 0, "1:1", "subhead", "forward", pickable), inputs(), 0, "1:1"));
    // An order saved before art direction came along names none of its layers.
    const template = buildScene("split", "single", "1:1", inputs().brand, frameContent(doc, inputs(), 0)).layers.map((layer) => layer.id);
    check(composeScene({ ...doc, frames: { "0:1:1": { layers: {}, order: template } } }, inputs(), 0, "1:1"));
  });

  it("let a person hide or move what art direction added", () => {
    const doc: DesignDoc = { ...defaultDesign("announcement"), art: art({ decor: "bold", extras: [{ kind: "rect", color: "secondary", x: 0.8, y: 0.05, width: 0.1, height: 0.1 }] }) };
    expect(find(composeScene(doc, inputs(), 0, "1:1"), "art-extra-0")).toBeDefined();
    expect(find(composeScene(setLayerHidden(doc, 0, "1:1", "art-extra-0", true), inputs(), 0, "1:1"), "art-extra-0")).toBeUndefined();
    const moved = composeScene(moveLayer(doc, 0, "1:1", "art-extra-0", { x: 0.5, y: 0.5, width: 0.1, height: 0.1 }), inputs(), 0, "1:1");
    expect(find(moved, "art-extra-0")).toMatchObject({ x: 0.5, y: 0.5 });
  });

  it("without art direction draw every template as the template does, with the rules every design keeps", () => {
    for (const template of TEMPLATE_KEYS) {
      for (const ratio of RATIO_KEYS) {
        const doc = defaultDesign(template);
        const plain = keepDesignRules(buildScene(template, "single", ratio, inputs().brand, frameContent(doc, inputs(), 0)));
        expect(composeScene(doc, inputs(), 0, ratio)).toEqual({ ...plain, language: "en" });
      }
    }
  });
});

describe("words written for the graphic", () => {
  const imageText = { headline: "Spring sale", subline: "20% off every bike", cta: "Shop the sale", badge: "Half off" };

  it("replace the headline, caption lead, call to action and badge of a single image", () => {
    expect(frameText(defaultDesign("split"), inputs({ imageText }), 0)).toMatchObject({
      headline: "Spring sale",
      subhead: "20% off every bike",
      cta: "Shop the sale",
      badge: "Half off",
    });
  });

  it("fall back to the post's own words where they are empty", () => {
    const text = frameText(defaultDesign("split"), inputs({ imageText: { headline: "  ", subline: "", badge: null } }), 0);
    expect(text).toMatchObject({ headline: "Spring sale on every bike", cta: "Shop now", badge: "20% off" });
    expect(text.subhead).toContain("Every bike is 20% off");
  });

  it("lose to text a person typed", () => {
    const doc = { ...defaultDesign("split"), text: { "0:headline": "Typed", "0:cta": "" } };
    expect(frameText(doc, inputs({ imageText }), 0)).toMatchObject({ headline: "Typed", cta: "", subhead: "20% off every bike" });
  });

  it("leave carousel slides as written", () => {
    const carousel = { ...CAROUSEL, post: { ...CAROUSEL.post, imageText } };
    expect(frameText(defaultDesign("carousel"), carousel, 0)).toMatchObject({ headline: "Spring is here", subhead: "" });
    expect(frameText(defaultDesign("carousel"), carousel, 2).cta).toBe("Shop now");
  });
});

describe("approved versions", () => {
  const frozen = (post: Record<string, unknown> = {}, design: unknown = null) => ({
    post: {
      id: "3f1e2d4c-5b6a-4798-8a7b-6c5d4e3f2a1b",
      channel: "instagram",
      language: "en",
      format: "single",
      headline: "Spring sale on every bike",
      caption: "Every bike is 20% off.",
      cta: "Shop now",
      link: null,
      hashtags: [],
      slides: [],
      claims: [],
      asset_id: null,
      template_key: "split",
      ...post,
    },
    design,
    brand: {},
    facts: {},
  });

  it("keep the art direction they were approved with", () => {
    const snapshot = readSnapshot(frozen({}, { version: 1, template: "split", art: { mode: "dark", mirror: true } }))!;
    expect(snapshotDesign(snapshot).art).toMatchObject({ mode: "dark", mirror: true });
  });

  it("draw the words written for the graphic when they froze them, and the post's own otherwise", () => {
    const placeholder = (field: string) => field;
    const imageText = { headline: "Spring sale", subline: "20% off", cta: "Shop the sale", badge: null };
    const withText = snapshotInputs(readSnapshot(frozen({ image_text: imageText }))!, placeholder, false);
    expect(withText.post.imageText).toEqual(imageText);
    expect(frameText(defaultDesign("split"), withText, 0)).toMatchObject({ headline: "Spring sale", cta: "Shop the sale" });
    expect(snapshotInputs(readSnapshot(frozen())!, placeholder, false).post.imageText).toBeUndefined();
    expect(snapshotInputs(readSnapshot(frozen({ image_text: "broken" }))!, placeholder, false).post.imageText).toBeUndefined();
  });
});
