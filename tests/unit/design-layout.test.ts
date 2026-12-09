import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors } from "@/lib/brand/defaults";
import { applyArt, artLook, directArt } from "@/lib/design/art";
import type { ArtDirection } from "@/lib/design/art-schema";
import { contrastRatio, MIN_TEXT_CONTRAST } from "@/lib/design/color";
import { composeScene, frameContent, layoutArt } from "@/lib/design/compose";
import { defaultDesign } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
import { backdropColor } from "@/lib/design/contrast";
import type { Measure } from "@/lib/design/fit";
import { buildComposed, calmVariant, composedFallbacks, estimateLines } from "@/lib/design/layout/engine";
import { clipOutline } from "@/lib/design/layout/outline";
import { randomComposition } from "@/lib/design/layout/random";
import { compositionKey, MOTIFS, PHOTO_PLACEMENTS, PHOTO_SHAPES, type Composition } from "@/lib/design/layout/schema";
import { nodeSpecs, prepareScene } from "@/lib/design/render";
import { CLIP_KINDS, RATIO_KEYS, RATIOS, type Layer, type Ratio, type Scene, type TextLayer } from "@/lib/design/scene";
import type { FrameKind, TemplateContent, TemplateLook } from "@/lib/design/template-kit";

const PHOTO = "5b0f4c1e-2a6d-4f3b-9c8e-1d2e3f4a5b6c";
const EPSILON = 1e-6;
const KINDS: FrameKind[] = ["single", "cover", "content", "closing"];

const EN: TemplateContent = {
  headline: "A desk you can come back to, at a spring price",
  subhead: "Try the Pro plan for KRW 49,000 a month, now 20% off until March 31.",
  body: "Window seats, quiet call rooms and coffee that keeps up with your deadlines.",
  cta: "Book a desk",
  badge: "20% off",
  photo: PHOTO,
};
const KO: TemplateContent = {
  headline: "다시 찾고 싶은 내 자리, 봄 가격으로",
  subhead: "프로 플랜을 월 49,000원에 만나 보세요. 3월 31일까지 20% 할인해 드려요.",
  body: "창가 자리와 조용한 통화실, 마감까지 함께하는 커피가 기다립니다.",
  cta: "자리 예약하기",
  badge: "20% 할인",
  photo: PHOTO,
};

/** A muted kit on a warm off-white, unlike the default in every colour. */
const STUDIO: BrandColors = { primary: "#1f4e5f", secondary: "#8a9a8c", accent: "#c8553d", background: "#faf7f2", text: "#1b2326" };
/** A dark kit: white text on a deep page. */
const NIGHT: BrandColors = { primary: "#facc15", secondary: "#38bdf8", accent: "#f472b6", background: "#0f172a", text: "#f8fafc" };

const look = (colors: BrandColors = DEFAULT_COLORS, hasLogo = true): TemplateLook => ({ colors, fonts: DEFAULT_FONTS, hasLogo });

function sceneOf(layout: Composition, kind: FrameKind, ratio: Ratio, content: TemplateContent = EN, kit: TemplateLook = look()): Scene {
  const built = buildComposed(layout, kind, ratio, kit, content);
  return { ratio, background: built.background, layers: built.layers.filter((layer): layer is Layer => layer !== null) };
}

/** The words a frame of this kind shows. */
function contentFor(kind: FrameKind, base: TemplateContent): TemplateContent {
  if (kind === "single") return { ...base, body: "" };
  if (kind === "cover") return { ...base, body: "", cta: "" };
  if (kind === "content") return { ...base, subhead: "", cta: "", badge: null };
  return { ...base, subhead: "", badge: null };
}

const SEEDS = Array.from({ length: 48 }, (_, i) => i + 1);

/** Every seeded composition in every frame and ratio, in English or Korean, with or without a photo and logo. */
const CASES = SEEDS.flatMap((seed) =>
  RATIO_KEYS.map((ratio, r) => ({
    seed,
    ratio,
    kind: KINDS[(seed + r) % KINDS.length]!,
    lang: (seed + r) % 3 === 0 ? "ko" : "en",
    photo: (seed + r) % 5 !== 0,
    logo: (seed + r) % 7 !== 0,
    kit: [DEFAULT_COLORS, STUDIO, NIGHT][(seed + r) % 3]!,
  })),
);

const texts = (scene: Scene): TextLayer[] => scene.layers.filter((layer): layer is TextLayer => layer.type === "text" && layer.text.trim() !== "");
type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > EPSILON && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > EPSILON;
const contains = (outer: Box, inner: Box) =>
  inner.x >= outer.x - EPSILON && inner.y >= outer.y - EPSILON && inner.x + inner.width <= outer.x + outer.width + EPSILON && inner.y + inner.height <= outer.y + outer.height + EPSILON;
const clearZone = (logo: Box, ratio: Ratio): Box => {
  const padY = logo.height * 0.25;
  const padX = (padY * RATIOS[ratio].height) / RATIOS[ratio].width;
  return { x: logo.x - padX, y: logo.y - padY, width: logo.width + 2 * padX, height: logo.height + 2 * padY };
};

describe.each(CASES)("composition $seed as a $kind frame at $ratio ($lang)", ({ seed, ratio, kind, lang, photo, logo, kit }) => {
  const layout = randomComposition(seed);
  const content = contentFor(kind, { ...(lang === "ko" ? KO : EN), photo: photo ? PHOTO : null });
  const scene = sceneOf(layout, kind, ratio, content, look(kit, logo));
  const aspect = RATIOS[ratio].width / RATIOS[ratio].height;

  it("keeps every layer on the canvas, with unique ids an edit can name, few enough to reorder", () => {
    expect(scene.layers.length).toBeLessThanOrEqual(40);
    expect(new Set(scene.layers.map((layer) => layer.id)).size).toBe(scene.layers.length);
    for (const layer of scene.layers) {
      expect(layer.id).toMatch(/^[a-z0-9-]{1,40}$/);
      expect(layer.x, layer.id).toBeGreaterThanOrEqual(-EPSILON);
      expect(layer.y, layer.id).toBeGreaterThanOrEqual(-EPSILON);
      expect(layer.width, layer.id).toBeGreaterThan(0);
      expect(layer.height, layer.id).toBeGreaterThan(0);
      expect(layer.x + layer.width, layer.id).toBeLessThanOrEqual(1 + EPSILON);
      expect(layer.y + layer.height, layer.id).toBeLessThanOrEqual(1 + EPSILON);
    }
  });

  it("shows every word it was given", () => {
    const slots = texts(scene).flatMap((layer) => (layer.slot ? [layer.slot] : []));
    for (const slot of ["headline", "subhead", "body", "cta", "badge"] as const) {
      const value = content[slot];
      expect(slots.includes(slot), slot).toBe(typeof value === "string" && value.trim() !== "");
    }
  });

  it("keeps text inside a safe margin, apart, able to hold a line, and no smaller than readable", () => {
    const layers = texts(scene);
    const landscape = ratio === "1.91:1";
    for (const layer of layers) {
      expect(layer.x, layer.id).toBeGreaterThanOrEqual(0.05 - EPSILON);
      expect(layer.y, layer.id).toBeGreaterThanOrEqual(0.05 - EPSILON);
      expect(layer.x + layer.width, layer.id).toBeLessThanOrEqual(0.95 + EPSILON);
      expect(layer.y + layer.height, layer.id).toBeLessThanOrEqual(0.95 + EPSILON);
      if (ratio === "9:16") {
        expect(layer.y, layer.id).toBeGreaterThanOrEqual(0.1 - EPSILON);
        expect(layer.y + layer.height, layer.id).toBeLessThanOrEqual(0.9 + EPSILON);
      }
      expect(layer.height, layer.id).toBeGreaterThanOrEqual(layer.style.size * layer.style.lineHeight * aspect - 1e-4);
      if (layer.slot) {
        const floor = layer.slot === "headline" ? (landscape ? 0.034 : 0.04) : landscape ? 0.02 : 0.024;
        expect(layer.style.minSize, layer.id).toBeGreaterThanOrEqual(floor - 1e-5);
      }
    }
    for (const [index, a] of layers.entries()) {
      for (const b of layers.slice(index + 1)) expect(overlaps(a, b), `${a.id} and ${b.id}`).toBe(false);
    }
  });

  it("colours every text to read at 4.5:1 on what is behind it, whatever the photo shows", () => {
    scene.layers.forEach((layer, index) => {
      if (layer.type !== "text" || layer.text.trim() === "") return;
      for (const tone of ["#000000", "#ffffff"]) {
        const behind = backdropColor(scene, index, () => tone);
        expect(behind, layer.id).not.toBeNull();
        expect(contrastRatio(layer.style.color, behind!), `${layer.id} on ${behind} with the photo ${tone}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    });
  });

  it("never sets text across the edge of a field, panel or photo", () => {
    const backdrops = scene.layers.filter((layer) => ["page-field", "page-band", "page-shade", "panel", "photo"].includes(layer.id));
    // Text on its own shape (a badge, a button, a panel over a framed photo) reads on that shape alone.
    const carriers = scene.layers.filter((layer) => ["badge-shape", "cta-button", "cta-dot", "headline-mark", "headline-box", "panel", "page-shade"].includes(layer.id));
    for (const text of texts(scene)) {
      if (carriers.some((carrier) => contains(carrier, text))) continue;
      for (const backdrop of backdrops) {
        if (!overlaps(backdrop, text)) continue;
        expect(contains(backdrop, text), `${text.id} across ${backdrop.id}`).toBe(true);
      }
    }
  });

  it("draws the logo last, clear of the words and of decoration", () => {
    const index = scene.layers.findIndex((layer) => layer.type === "logo");
    expect(index >= 0).toBe(logo && kind !== "content");
    if (index < 0) return;
    expect(index).toBe(scene.layers.length - 1);
    const zone = clearZone(scene.layers[index]!, ratio);
    expect(zone.x).toBeGreaterThanOrEqual(-EPSILON);
    expect(zone.y).toBeGreaterThanOrEqual(-EPSILON);
    for (const layer of scene.layers) {
      const read = layer.type === "text" || layer.id.startsWith("motif-") || layer.id.startsWith("badge") || layer.id.startsWith("cta");
      if (read) expect(overlaps(layer, zone), layer.id).toBe(false);
      // Never half on a panel and half off it.
      if (layer.id === "panel" && overlaps(layer, zone)) expect(contains(layer, zone), "logo across the panel's edge").toBe(true);
    }
  });

  it("keeps decoration off the words", () => {
    const motifs = scene.layers.filter((layer) => layer.id.startsWith("motif-"));
    for (const motif of motifs) for (const text of texts(scene)) expect(overlaps(motif, text), `${motif.id} over ${text.id}`).toBe(false);
  });
});

describe("the photo", () => {
  it.each(PHOTO_PLACEMENTS.flatMap((placement) => PHOTO_SHAPES.map((shape) => ({ placement, shape }))))("is drawn $placement in a $shape frame, or as brand colour without one", ({ placement, shape }) => {
    const layout: Composition = { ...randomComposition(3), photo: { placement, shape, scale: 0.7, tilt: 4 } };
    for (const ratio of RATIO_KEYS) {
      const withPhoto = sceneOf(layout, "single", ratio, contentFor("single", EN)).layers.find((layer) => layer.id === "photo");
      const without = sceneOf(layout, "single", ratio, { ...contentFor("single", EN), photo: null }).layers.find((layer) => layer.id === "photo");
      if (placement === "none") {
        expect(withPhoto).toBeUndefined();
        continue;
      }
      expect(withPhoto).toMatchObject({ type: "image", slot: "photo", assetId: PHOTO });
      expect(without).toMatchObject({ type: "shape", slot: "photo" });
      const clip = withPhoto?.type === "image" ? withPhoto.style.clip?.kind : undefined;
      const expected = { circle: "ellipse", blob: "blob", arch: "arch", slant: "slant", ticket: "ticket" }[shape as string];
      expect(clip).toBe(expected);
      if (shape === "polaroid") expect(sceneOf(layout, "single", ratio, contentFor("single", EN)).layers.map((layer) => layer.id)).toContain("photo-frame");
    }
  });

  it("never draws an arch, pill or rounded frame beside the words as a thin sliver of the photo", () => {
    const least = { arch: 0.6, pill: 0.6, rounded: 0.45 } as const;
    for (const shape of ["arch", "pill", "rounded"] as const) {
      for (const placement of ["left", "right"] as const) {
        for (const ratio of ["1:1", "4:5"] as const) {
          for (const scale of [0.3, 0.6, 1]) {
            for (const tilt of [0, 4]) {
              const layout: Composition = { ...randomComposition(3), photo: { placement, shape, scale, tilt } };
              const scene = sceneOf(layout, "single", ratio, contentFor("single", EN));
              const photo = scene.layers.find((layer) => layer.id === "photo");
              const where = `${shape} ${placement} at ${ratio}, scale ${scale}, tilt ${tilt}`;
              expect(photo, where).toBeDefined();
              const aspect = (photo!.width * RATIOS[ratio].width) / (photo!.height * RATIOS[ratio].height);
              expect(aspect, where).toBeGreaterThanOrEqual(least[shape]);
              // Still a presence on the page, and clear of the words.
              expect(photo!.width, where).toBeGreaterThanOrEqual(0.2);
              for (const text of texts(scene)) if (text.slot !== "badge") expect(overlaps(text, photo!), `${where}: ${text.id}`).toBe(false);
            }
          }
        }
      }
    }
  });

  it("keeps the subject of a photo in an arch clear of its dome: the focus sits a little below the middle", () => {
    const cropOf = (shape: "arch" | "pill") => {
      const layout: Composition = { ...randomComposition(3), photo: { placement: "left", shape, scale: 0.6, tilt: 0 } };
      const scene = sceneOf(layout, "single", "1:1", contentFor("single", EN));
      // A tall photo: the frame shows a window of its height.
      const image = { width: 300, height: 900 } as unknown as ImageBitmap;
      const spec = nodeSpecs(prepareScene(scene, (value, font) => value.length * font.size * 0.5), { photos: { [PHOTO]: image }, logo: null }).find((node) => node.id === "photo");
      const crop = (spec?.attrs as { crop?: { x: number; y: number; width: number; height: number } } | undefined)?.crop;
      expect(crop, shape).toBeDefined();
      return crop!;
    };
    const arch = cropOf("arch");
    const pill = cropOf("pill");
    // The pill's window is centred on the photo; the arch's starts higher, so more of the photo above its middle shows.
    expect(pill.y + pill.height / 2).toBeCloseTo(450, 0);
    expect(arch.y).toBeLessThan(450 - arch.height / 2 - 1);
    expect(450 - arch.y).toBeCloseTo(arch.height * 0.55, 0);
  });

  it("composes each placement for the canvas: beside the words on a banner, above them in a story", () => {
    const layout: Composition = { ...randomComposition(5), photo: { placement: "left", shape: "rect", scale: 0.8, tilt: 0 }, text: { ...randomComposition(5).text, anchor: "middle-right", panel: "none" } };
    const wide = sceneOf(layout, "single", "1.91:1", contentFor("single", EN));
    const wPhoto = wide.layers.find((layer) => layer.id === "photo")!;
    for (const text of texts(wide)) if (text.slot !== "badge") expect(text.x).toBeGreaterThanOrEqual(wPhoto.x + wPhoto.width);
    const tall = sceneOf(layout, "single", "9:16", contentFor("single", EN));
    const tPhoto = tall.layers.find((layer) => layer.id === "photo")!;
    for (const text of texts(tall)) if (text.slot !== "badge") expect(text.y).toBeGreaterThanOrEqual(tPhoto.y + tPhoto.height);
  });
});

describe("the button", () => {
  const LABEL = "Book your free desk tour";
  /** Bold Latin at about 0.55 em a character: the estimate leans wider. */
  const measure: Measure = (value, font) => Array.from(value).length * font.size * 0.55;

  it.each(SEEDS.slice(0, 24))("fits a 24-character label whole at its starting size (composition %i)", (seed) => {
    expect(LABEL).toHaveLength(24);
    for (const ratio of RATIO_KEYS) {
      const scene = sceneOf(randomComposition(seed), "single", ratio, { ...contentFor("single", EN), cta: LABEL });
      const prepared = prepareScene(scene, measure);
      const label = prepared.scene.layers.find((layer): layer is TextLayer => layer.type === "text" && layer.slot === "cta")!;
      const fit = prepared.text[label.id]!;
      expect(fit.truncated, ratio).toBe(false);
      expect(fit.shrunk, ratio).toBe(false);
      expect(fit.lines, ratio).toEqual([label.style.uppercase ? LABEL.toUpperCase() : LABEL]);
      expect(fit.size, ratio).toBeCloseTo(label.style.size * prepared.width, 6);
      const button = scene.layers.find((layer) => layer.id === "cta-button")!;
      if (randomComposition(seed).cta !== "underline") expect(contains(button, label)).toBe(true);
    }
  });
});

describe("the badge", () => {
  /** Wider than the layout's own estimate, as a currency sign in a fallback face can draw. */
  const measure: Measure = (value, font) => Array.from(value).length * font.size * 0.72;

  it.each(["burst", "circle", "stamp", "pill", "ribbon", "tag"] as const)("never breaks a price across lines (%s)", (badge) => {
    for (const price of ["₩39,000", "$1,249.99", "₩1,290,000 only"]) {
      for (const ratio of RATIO_KEYS) {
        const scene = sceneOf({ ...randomComposition(3), badge }, "single", ratio, { ...contentFor("single", EN), badge: price });
        const prepared = prepareScene(scene, measure);
        const label = prepared.scene.layers.find((layer): layer is TextLayer => layer.type === "text" && layer.slot === "badge")!;
        const fit = prepared.text[label.id]!;
        expect(fit.truncated, `${price} at ${ratio}`).toBe(false);
        expect(fit.overflow, `${price} at ${ratio}`).toBe(false);
        // Each line is made of whole words of the price.
        const words = (label.style.uppercase ? price.toUpperCase() : price).split(" ");
        for (const line of fit.lines) for (const word of line.split(" ")) expect(words, `${price} at ${ratio}: ${fit.lines.join(" / ")}`).toContain(word);
      }
    }
  });
});

describe("variety", () => {
  /** What is drawn, as geometry and look: two layouts that look alike give the same signature. */
  const signature = (scene: Scene) =>
    JSON.stringify(
      scene.layers.map((layer) => [
        layer.id,
        Math.round(layer.x * 200),
        Math.round(layer.y * 200),
        Math.round(layer.width * 200),
        Math.round(layer.height * 200),
        layer.type === "shape" ? [layer.style.kind, layer.style.clip?.kind, layer.style.radius, Boolean(layer.style.stroke)] : layer.type === "image" ? [layer.style.clip?.kind, layer.style.radius] : layer.type === "text" ? [layer.style.align, layer.style.uppercase, layer.style.outline] : [],
      ]),
    );

  it("draws compositions with different keys differently", () => {
    const layouts = Array.from({ length: 80 }, (_, i) => randomComposition(i + 100));
    for (const ratio of RATIO_KEYS) {
      const seen = new Map<string, string>();
      for (const layout of layouts) {
        const key = compositionKey(layout);
        const drawn = signature(sceneOf(layout, "single", ratio, contentFor("single", EN)));
        const other = seen.get(drawn);
        if (other !== undefined) expect(other, `${ratio}: ${key} draws like ${other}`).toBe(key);
        seen.set(drawn, key);
      }
    }
  });

  it("composes each canvas for its shape", () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const shapes = RATIO_KEYS.map((ratio) => signature(sceneOf(randomComposition(seed), "single", ratio, contentFor("single", EN))));
      expect(new Set(shapes).size).toBe(RATIO_KEYS.length);
    }
  });

  it("is deterministic: the same composition always gives the same scene", () => {
    for (const seed of SEEDS.slice(0, 6)) for (const ratio of RATIO_KEYS) expect(sceneOf(randomComposition(seed), "cover", ratio)).toEqual(sceneOf(randomComposition(seed), "cover", ratio));
  });

  it("draws every motif somewhere on an open poster", () => {
    for (const kind of MOTIFS) {
      const layout: Composition = {
        ...randomComposition(9),
        photo: { placement: "none", shape: "rect", scale: 0.5, tilt: 0 },
        text: { anchor: "center", align: "center", panel: "none", headline: "bold", scale: "airy" },
        motif: { kind, place: "top-right", intensity: 0.8 },
      };
      const motifs = sceneOf(layout, "single", "1:1", { ...contentFor("single", EN), badge: null }).layers.filter((layer) => layer.id.startsWith("motif-"));
      if (kind === "none") expect(motifs).toEqual([]);
      else expect(motifs.length, kind).toBeGreaterThan(0);
    }
  });

  it("rarely falls back to a plain poster with copy of a usual length", () => {
    let plain = 0;
    let total = 0;
    for (const seed of SEEDS) {
      for (const ratio of RATIO_KEYS) {
        total += 1;
        if (composedFallbacks(randomComposition(seed), "single", ratio, look(), contentFor("single", EN)).some((reason) => reason.includes("plain poster"))) plain += 1;
      }
    }
    expect(plain / total).toBeLessThan(0.05);
  });
});

describe("carousels", () => {
  it("keeps the cover's type, decoration and button on calmer reading and closing slides", () => {
    const cover = { ...randomComposition(21), motif: { kind: "rings" as const, place: "top-left" as const, intensity: 0.8 } };
    for (const kind of ["content", "closing"] as const) {
      const calm = calmVariant(cover, kind);
      expect(calm.photo.placement).toBe("none");
      expect(calm.motif.kind).toBe("rings");
      expect(calm.cta).toBe(cover.cta);
      expect(calm.text.panel).toBe("none");
      expect(["huge", "outlined", "marker", "boxed"]).not.toContain(calm.text.headline);
    }
  });

  it("holds a reading slide's words in the middle of the page, on the cover's side", () => {
    for (const [anchor, expected] of [
      ["top-left", "middle-left"],
      ["bottom-right", "middle-right"],
      ["top", "center"],
      ["center", "center"],
    ] as const) {
      const cover: Composition = { ...randomComposition(21), text: { ...randomComposition(21).text, anchor } };
      expect(calmVariant(cover, "content").text.anchor, anchor).toBe(expected);
    }
  });

  /** The words' block (text and button) and the safe area, as shares of the canvas height. */
  const block = (scene: Scene) => {
    const words = scene.layers.filter((layer) => layer.type === "text" || layer.id === "cta-button");
    const top = Math.min(...words.map((layer) => layer.y));
    const end = Math.max(...words.map((layer) => layer.y + layer.height));
    const safe = scene.ratio === "9:16" ? { top: 0.1, end: 0.9 } : (() => {
      const { width, height } = RATIOS[scene.ratio];
      const margin = Math.max(0.065 * Math.min(width, height), 0.05 * width, 0.05 * height) / height;
      return { top: margin, end: 1 - margin };
    })();
    return { top, end, safe };
  };

  it("sets short reading-slide copy large and in the middle of the page, with its decoration kept", () => {
    const short: TemplateContent = { headline: "Quiet rooms for calls", subhead: "", body: "Book one from the app in seconds.", cta: "", badge: null, photo: null };
    for (const seed of SEEDS.slice(0, 16)) {
      const layout = randomComposition(seed);
      for (const ratio of RATIO_KEYS) {
        const scene = sceneOf(layout, "content", ratio, short);
        const where = `composition ${seed} at ${ratio}`;
        const { top, end, safe } = block(scene);
        const room = safe.end - safe.top;
        // Centred in the page, not hung from its top.
        expect(Math.abs((top + end) / 2 - (safe.top + safe.end) / 2), where).toBeLessThan(0.02);
        // A real share of the page.
        expect((end - top) / room, where).toBeGreaterThanOrEqual(0.5);
        expect(top, where).toBeGreaterThanOrEqual(safe.top - EPSILON);
        expect(end, where).toBeLessThanOrEqual(safe.end + EPSILON);
        const words = texts(scene);
        for (const [index, a] of words.entries()) for (const b of words.slice(index + 1)) expect(overlaps(a, b), `${where}: ${a.id} and ${b.id}`).toBe(false);
        const motifs = scene.layers.filter((layer) => layer.id.startsWith("motif-"));
        if (layout.motif.kind !== "none") expect(motifs.length, `${where}: ${layout.motif.kind}`).toBeGreaterThan(0);
        for (const motif of motifs) for (const text of words) expect(overlaps(motif, text), `${where}: ${motif.id} over ${text.id}`).toBe(false);
      }
    }
  });

  it("lets a long reading-slide headline take more lines rather than shrink into the top of an upright page", () => {
    const long: TemplateContent = {
      headline: "Three ways to make your desk feel like home this spring",
      subhead: "",
      body: "Bring a plant, claim a window seat and keep your mug on the shelf we save for regulars. Members also get lockers.",
      cta: "",
      badge: null,
      photo: null,
    };
    for (const seed of SEEDS.slice(0, 16)) {
      for (const ratio of ["4:5", "9:16"] as const) {
        const { top, end, safe } = block(sceneOf(randomComposition(seed), "content", ratio, long));
        expect((end - top) / (safe.end - safe.top), `composition ${seed} at ${ratio}`).toBeGreaterThanOrEqual(0.6);
      }
    }
  });

  it("keeps every word of a reading slide whole", () => {
    const measure: Measure = (value, font) => Array.from(value).length * font.size * 0.55;
    for (const seed of SEEDS) {
      for (const ratio of RATIO_KEYS) {
        for (const base of [EN, KO]) {
          const content = contentFor("content", base);
          if (composedFallbacks(randomComposition(seed), "content", ratio, look(), content).some((reason) => reason.includes("level 2") || reason.includes("poster"))) continue;
          expect(prepareScene(sceneOf(randomComposition(seed), "content", ratio, content), measure).truncated, `composition ${seed} at ${ratio}`).toEqual([]);
        }
      }
    }
  });

  it("turns the closing slide to the brand colour and leaves the logo off reading slides", () => {
    const layout = randomComposition(4);
    expect(sceneOf(layout, "closing", "1:1", contentFor("closing", EN)).background).toBe(DEFAULT_COLORS.primary);
    expect(sceneOf(layout, "content", "1:1", contentFor("content", EN)).layers.some((layer) => layer.type === "logo")).toBe(false);
  });
});

describe("text estimates", () => {
  it("wraps at spaces, and breaks words longer than a line", () => {
    expect(estimateLines("one two", 10, 1000)).toBe(1);
    expect(estimateLines("one two three four", 10, 30)).toBe(4);
    expect(estimateLines("abcdefghijklmnopqrstuvwxyz", 10, 50)).toBeGreaterThanOrEqual(3);
    expect(estimateLines("첫 줄\n둘째 줄", 10, 1000)).toBe(2);
  });
});

describe("outlines", () => {
  it.each(CLIP_KINDS.flatMap((kind) => (["left", "right", "top", "bottom", undefined] as const).map((side) => ({ kind, side }))))("traces a $kind facing $side inside its box", ({ kind, side }) => {
    const points = clipOutline({ kind, ...(side ? { side } : {}), seed: 7 }, 300, 200);
    expect(points.length).toBeGreaterThanOrEqual(8);
    for (let i = 0; i + 1 < points.length; i += 2) {
      expect(points[i]).toBeGreaterThanOrEqual(-0.01);
      expect(points[i]).toBeLessThanOrEqual(300.01);
      expect(points[i + 1]).toBeGreaterThanOrEqual(-0.01);
      expect(points[i + 1]).toBeLessThanOrEqual(200.01);
    }
  });

  it("draws a photo cut to an outline as one clipped node, and its wash in the same outline", () => {
    const layout: Composition = { ...randomComposition(2), photo: { placement: "left", shape: "circle", scale: 0.7, tilt: 0 } };
    const scene = applyArt(sceneOf(layout, "single", "1:1", contentFor("single", EN)), { mode: "light", accent: "accent", fonts: "brand", decor: "geometric", seed: 0, mirror: false, photo: "duotone", logo: "auto", background: null, extras: [] }, {
      colors: DEFAULT_COLORS,
      hasLogo: true,
    });
    const wash = scene.layers.find((layer) => layer.id === "photo-wash");
    expect(wash?.type === "shape" && wash.style.clip?.kind).toBe("ellipse");
    const image = { width: 400, height: 300 } as unknown as ImageBitmap;
    const specs = nodeSpecs(prepareScene(scene, (value, font) => value.length * font.size * 0.5), { photos: { [PHOTO]: image }, logo: null });
    const photo = specs.find((spec) => spec.id === "photo");
    expect(photo?.kind).toBe("clipped");
    if (photo?.kind === "clipped") {
      expect(photo.attrs.image).toBe(image);
      expect(photo.attrs.outline.length).toBeGreaterThan(100);
    }
    expect(specs.find((spec) => spec.id === "photo-wash")?.kind).toBe("clipped");
  });
});

describe("each choice shows", () => {
  /** What is drawn, as geometry and look. */
  const drawn = (layout: Composition, ratio: Ratio, content: TemplateContent) =>
    JSON.stringify(
      sceneOf(layout, "single", ratio, content).layers.map((layer) => [
        layer.id,
        Math.round(layer.x * 400),
        Math.round(layer.y * 400),
        Math.round(layer.width * 400),
        Math.round(layer.height * 400),
        layer.type === "shape" ? [layer.style.kind, layer.style.clip, layer.style.radius, layer.style.stroke, layer.style.gradient?.type] : layer.type === "image" ? [layer.style.clip, layer.style.radius] : layer.type === "text" ? [layer.style.align, layer.style.uppercase, layer.style.outline, layer.style.weight] : [],
      ]),
    );

  type Field = { name: string; values: readonly string[]; set: (layout: Composition, value: string) => Composition };
  const FIELDS: Field[] = [
    { name: "placement", values: PHOTO_PLACEMENTS, set: (l, v) => ({ ...l, photo: { ...l.photo, placement: v as Composition["photo"]["placement"] } }) },
    { name: "shape", values: PHOTO_SHAPES, set: (l, v) => ({ ...l, photo: { ...l.photo, shape: v as Composition["photo"]["shape"] } }) },
    { name: "background", values: ["solid", "duo", "diagonal", "gradient", "spotlight", "frame", "band", "generated"], set: (l, v) => ({ ...l, background: v as Composition["background"] }) },
    { name: "anchor", values: ["top-left", "top", "top-right", "middle-left", "center", "middle-right", "bottom-left", "bottom", "bottom-right"], set: (l, v) => ({ ...l, text: { ...l.text, anchor: v as Composition["text"]["anchor"] } }) },
    { name: "panel", values: ["none", "card", "band", "glass", "outline", "tab"], set: (l, v) => ({ ...l, text: { ...l.text, panel: v as Composition["text"]["panel"] } }) },
    { name: "headline", values: ["bold", "huge", "caps", "outlined", "marker", "underline", "boxed", "quiet"], set: (l, v) => ({ ...l, text: { ...l.text, headline: v as Composition["text"]["headline"] } }) },
    { name: "motif", values: MOTIFS, set: (l, v) => ({ ...l, motif: { ...l.motif, kind: v as Composition["motif"]["kind"] } }) },
    { name: "badge", values: ["burst", "circle", "pill", "ribbon", "tag", "stamp"], set: (l, v) => ({ ...l, badge: v as Composition["badge"] }) },
    { name: "cta", values: ["pill", "outline", "underline", "block", "arrow", "tab"], set: (l, v) => ({ ...l, cta: v as Composition["cta"] }) },
  ];

  /** An open layout with room for every choice to show: a photo beside the words, decoration in a free corner. */
  const BASE: Composition = {
    photo: { placement: "left", shape: "rounded", scale: 0.6, tilt: 0 },
    background: "solid",
    text: { anchor: "middle-right", align: "left", panel: "none", headline: "bold", scale: "balanced" },
    motif: { kind: "dots", place: "bottom-left", intensity: 0.7 },
    badge: "burst",
    cta: "pill",
    seed: 42,
  };

  /**
   * Choices that may, by design, draw like another in some layouts: a page
   * field that would cross the words is left out, "generated" needs a photo
   * to paint the page with, decoration that cannot keep clear of the words
   * is left out, and the photo's shape means nothing without a photo.
   */
  const KNOWN: Record<string, Set<string>> = {
    background: new Set(["duo", "diagonal", "band", "generated"]),
    motif: new Set(MOTIFS),
    // A cutout frame needs a photo with its background removed; this content has none, so it is drawn edge to edge like rect.
    shape: new Set(["cutout"]),
    // A round badge that has to lead the words is drawn as a pill.
    badge: new Set(["circle", "stamp", "pill"]),
    // Outlined letters only for a short, large headline: this copy's is long, so it is set solid and bold.
    headline: new Set(["outlined"]),
  };

  it.each(FIELDS.map((field) => ({ field })))("draws every $field.name differently from the next, all else equal", ({ field }) => {
    const content = contentFor("single", EN);
    const collapses: string[] = [];
    for (const ratio of RATIO_KEYS) {
      const seen = new Map<string, string>();
      for (const value of field.values) {
        const picture = drawn(field.set(BASE, value), ratio, content);
        const twin = seen.get(picture);
        if (twin !== undefined) collapses.push(`${ratio}: ${value} draws like ${twin}`);
        else seen.set(picture, value);
      }
    }
    const unexpected = collapses.filter((collapse) => {
      const value = collapse.split(": ")[1]!.split(" draws")[0]!;
      return !KNOWN[field.name]?.has(value);
    });
    expect(unexpected, collapses.join("\n")).toEqual([]);
  });
});

describe("as drawn", () => {
  const POST_PHOTO = "0b8f1e52-7c4d-4a1b-9e3f-2d6c8a7b5e41";
  const inputs = (): DesignInputs => ({
    post: { format: "single", language: "en", headline: EN.headline, caption: EN.subhead, cta: "Book a desk", slides: [], assetId: POST_PHOTO },
    badge: "20% off",
    brand: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true },
    placeholder: (field) => `[${field}]`,
  });

  it("draws the stored layout in place of the template, and the template without one", () => {
    const layout = randomComposition(11);
    const doc = { ...defaultDesign("split"), layout };
    for (const ratio of RATIO_KEYS) {
      const composed = composeScene(doc, inputs(), 0, ratio);
      const expected = buildComposed(layout, "single", ratio, look(), frameContent(doc, inputs(), 0));
      expect(composed.layers.map((layer) => layer.id)).toEqual(expected.layers.flatMap((layer) => (layer ? [layer.id] : [])));
      expect(composeScene(defaultDesign("split"), inputs(), 0, ratio).layers.map((layer) => layer.id)).not.toEqual(composed.layers.map((layer) => layer.id));
    }
  });

  const ARTS: ArtDirection[] = [
    { mode: "dark", accent: "secondary", fonts: "brand", decor: "bold", seed: 3, mirror: true, photo: "duotone", logo: "top-right", background: null, extras: [] },
    { mode: "brand", accent: "accent", fonts: "brand", decor: "none", seed: 9, mirror: false, photo: "warm", logo: "bottom-left", background: null, extras: [] },
    { mode: "tint", accent: "primary", fonts: "brand", decor: "minimal", seed: 1, mirror: false, photo: "natural", logo: "auto", background: null, extras: [] },
  ];

  it.each(SEEDS.slice(0, 16))("keeps composition %i readable and clear once art direction is applied", (seed) => {
    for (const art of ARTS) {
      const doc = { ...defaultDesign("split"), layout: randomComposition(seed), art };
      for (const ratio of RATIO_KEYS) {
        const kit = artLook(inputs().brand, layoutArt(doc));
        const built = sceneOf(randomComposition(seed), "single", ratio, frameContent(doc, inputs(), 0), kit);
        const { scene, warnings } = directArt(built, layoutArt(doc), { colors: kit.colors, hasLogo: true });
        expect(warnings, `${ratio} ${art.mode}`).toEqual([]);
        scene.layers.forEach((layer, index) => {
          if (layer.type !== "text" || layer.text.trim() === "") return;
          for (const tone of ["#000000", "#ffffff"]) {
            const behind = backdropColor(scene, index, () => tone);
            expect(behind).not.toBeNull();
            expect(contrastRatio(layer.style.color, behind!), `${ratio} ${art.mode} ${layer.id}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
          }
        });
        // The same scene the editor and the export draw.
        expect(composeScene(doc, inputs(), 0, ratio).layers.map((layer) => layer.id)).toEqual(scene.layers.map((layer) => layer.id));
      }
    }
  });

  it("keeps every word whole unless the copy forced the last resort", () => {
    const measure: Measure = (value, font) => Array.from(value).length * font.size * 0.55;
    let lastResort = 0;
    let cut = 0;
    for (const seed of SEEDS) {
      for (const ratio of RATIO_KEYS) {
        const content = contentFor("single", EN);
        const reasons = composedFallbacks(randomComposition(seed), "single", ratio, look(), content);
        const truncated = prepareScene(sceneOf(randomComposition(seed), "single", ratio, content), measure).truncated;
        if (reasons.some((reason) => reason.includes("level 2") || reason.includes("poster"))) {
          lastResort += 1;
          if (truncated.length > 0) cut += 1;
          continue;
        }
        expect(truncated, `composition ${seed} at ${ratio}`).toEqual([]);
      }
    }
    // Recorded so a change that pushes more layouts to the last resort shows.
    // Today about one random layout in eight needs it for this copy, and about one in sixteen cuts supporting copy short.
    expect(lastResort).toBeLessThan(SEEDS.length * RATIO_KEYS.length * 0.15);
    expect(cut).toBeLessThan(SEEDS.length * RATIO_KEYS.length * 0.08);
  });
});

describe("design quality", () => {
  const SHORT: TemplateContent = { headline: "Spring desks are here", subhead: "Pro plan, 20% off until March 31", body: "", cta: "Book a desk", badge: "20% off", photo: null };
  const poster = (extra: Partial<Composition["text"]> = {}, background: Composition["background"] = "solid"): Composition => ({
    photo: { placement: "none", shape: "rect", scale: 0.7, tilt: 0 },
    background,
    text: { anchor: "center", align: "center", panel: "none", headline: "bold", scale: "balanced", ...extra },
    motif: { kind: "none", place: "top-right", intensity: 0.4 },
    badge: "pill",
    cta: "pill",
    seed: 7,
  });
  const headline = (scene: Scene) => scene.layers.find((layer): layer is TextLayer => layer.type === "text" && layer.slot === "headline")!;
  /** A size as a share of the canvas's short side (sizes are stored as shares of its width). */
  const ofShortSide = (size: number, ratio: Ratio) => (size * RATIOS[ratio].width) / Math.min(RATIOS[ratio].width, RATIOS[ratio].height);

  it("sets a typographic poster's headline large enough to fill its page", () => {
    for (const ratio of ["1:1", "4:5", "9:16"] as const) {
      for (const scale of ["airy", "balanced", "bold"] as const) {
        const scene = sceneOf(poster({ scale }), "single", ratio, SHORT);
        const head = headline(scene);
        // Airy keeps more space round the words, by design.
        expect(ofShortSide(head.style.size, ratio), `${ratio} ${scale}`).toBeGreaterThanOrEqual({ airy: 0.09, balanced: 0.105, bold: 0.115 }[scale]);
        // The words take a real share of the page, not a line in the middle of it.
        const texts = scene.layers.filter((layer) => layer.type === "text" || layer.id === "cta-button");
        const top = Math.min(...texts.map((layer) => layer.y));
        const end = Math.max(...texts.map((layer) => layer.y + layer.height));
        expect(end - top, `${ratio} ${scale}`).toBeGreaterThanOrEqual(scale === "airy" ? 0.35 : 0.45);
      }
    }
  });

  it("keeps the headline clearly dominant: larger than the subhead and the button", () => {
    for (const seed of SEEDS) {
      for (const ratio of RATIO_KEYS) {
        const scene = sceneOf(randomComposition(seed), "single", ratio, contentFor("single", EN));
        const sizes = Object.fromEntries(texts(scene).map((layer) => [layer.slot ?? layer.id, layer.style.size]));
        if (sizes.headline === undefined) continue;
        expect(sizes.headline, `${seed} ${ratio}`).toBeGreaterThan(sizes.subhead! * 1.2);
        expect(sizes.headline, `${seed} ${ratio}`).toBeGreaterThan(sizes.cta! * 1.2);
      }
    }
  });

  it("draws outlined letters only for a short headline set large, and a long one solid", () => {
    for (const ratio of RATIO_KEYS) {
      const short = headline(sceneOf(poster({ headline: "outlined" }), "single", ratio, { ...SHORT, headline: "Glow, bottled" }));
      expect(short.style.outline, ratio).toBeGreaterThanOrEqual(0.05);
      expect(ofShortSide(short.style.size, ratio), ratio).toBeGreaterThanOrEqual(0.1);
      const long = headline(sceneOf(poster({ headline: "outlined" }), "single", ratio, { ...SHORT, headline: EN.headline }));
      expect(long.style.outline, ratio).toBeUndefined();
      expect(long.style.weight, ratio).toBe(700);
    }
    // Wherever the random layouts draw an outline, it is a large one.
    for (const seed of SEEDS) {
      for (const ratio of RATIO_KEYS) {
        for (const layer of texts(sceneOf(randomComposition(seed), "single", ratio, { ...contentFor("single", EN), headline: "Glow, bottled" }))) {
          if (layer.style.outline) expect(ofShortSide(layer.style.size, ratio), `${seed} ${ratio}`).toBeGreaterThanOrEqual(0.1);
        }
      }
    }
  });

  it("gives every photo presence: never a small picture floating on the page", () => {
    for (const seed of SEEDS) {
      for (const ratio of RATIO_KEYS) {
        const layout = randomComposition(seed);
        if (layout.photo.placement === "none" || layout.photo.placement === "full") continue;
        const scene = sceneOf({ ...layout, photo: { ...layout.photo, scale: 0.3 } }, "single", ratio, contentFor("single", EN));
        const photo = scene.layers.find((layer) => layer.id === "photo");
        if (!photo) continue; // drawn as a plain poster
        const { width, height } = RATIOS[ratio];
        const short = Math.min(photo.width * width, photo.height * height) / Math.min(width, height);
        expect(short, `${seed} ${ratio} ${layout.photo.placement} ${layout.photo.shape}`).toBeGreaterThanOrEqual(ratio === "1.91:1" ? 0.14 : 0.17);
      }
    }
  });

  it("fills a poster's field of brand colour with the words, never leaving it empty", () => {
    for (const background of ["duo", "diagonal", "band"] as const) {
      for (const anchor of ["top-left", "top", "center", "middle-left", "middle-right", "bottom", "bottom-right"] as const) {
        for (const ratio of RATIO_KEYS) {
          const scene = sceneOf(poster({ anchor, align: anchor.endsWith("right") ? "right" : "left" }, background), "single", ratio, SHORT);
          const field = scene.layers.find((layer) => layer.id === "page-field" || layer.id === "page-band");
          if (!field) continue;
          expect(contains(field, headline(scene)), `${background} ${anchor} ${ratio}`).toBe(true);
        }
      }
    }
  });
});
