import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { contrastRatio } from "@/lib/design/color";
import { galleryTiles } from "@/lib/dev/gallery";
import { buildComposed, composedFallbacks } from "@/lib/design/layout/engine";
import { randomComposition } from "@/lib/design/layout/random";
import { balancedTop, biggerLogo, emptyBand, keepDesignRules, LOGO_MIN, MAX_EMPTY_BAND, MAX_LOGO_SCALE, readableLogo, straddles } from "@/lib/design/layout/rules";
import { TEXT_ANCHORS, type Composition } from "@/lib/design/layout/schema";
import { buildScene } from "@/lib/design/templates";
import { RATIO_KEYS, RATIOS, type Layer, type Scene } from "@/lib/design/scene";
import type { TemplateContent, TemplateLook } from "@/lib/design/template-kit";
import { leadOf } from "@/lib/jobs/handlers/pipeline";

// The rules every design keeps, whatever the art director chose.

const PHOTO = "5b0f4c1e-2a6d-4f3b-9c8e-1d2e3f4a5b6c";
const CONTENT: TemplateContent = { headline: "Two pizzas, one price", subhead: "Every Friday in December", body: "", cta: "Order now", badge: "20% off", photo: PHOTO };
const LOOK: TemplateLook = { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true };
/** Copy of a realistic length in three scripts, as a post's graphic shows it. */
const COPIES: Record<string, TemplateContent> = {
  en: { headline: "A desk you can come back to, at a spring price", subhead: "Try the Pro plan for KRW 49,000 a month, now 20% off until March 31.", body: "", cta: "Book a desk", badge: "20% off", photo: PHOTO },
  ko: { headline: "다시 찾고 싶은 내 자리, 봄 가격으로", subhead: "프로 플랜을 월 49,000원에 만나 보세요. 3월 31일까지 20% 할인해 드려요.", body: "", cta: "자리 예약하기", badge: "20% 할인", photo: PHOTO },
  hi: { headline: "हर शुक्रवार दो पिज़्ज़ा, एक दाम", subhead: "दिसंबर के हर शुक्रवार, दो पिज़्ज़ा एक की कीमत में। अभी ऑर्डर करें।", body: "", cta: "अभी ऑर्डर करें", badge: "20% छूट", photo: PHOTO },
};
const poster = (reasons: string[]) => reasons.some((reason) => reason.includes("plain poster"));
const overlap = (a: Layer, b: Layer) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1e-6;
const scene = (layout: Composition, ratio: (typeof RATIO_KEYS)[number], look: TemplateLook = LOOK, content = CONTENT): Scene => {
  const built = buildComposed(layout, "single", ratio, look, content);
  return { ratio, background: built.background, layers: built.layers.filter((layer): layer is Layer => layer !== null) };
};
const shortShare = (layer: Layer, ratio: (typeof RATIO_KEYS)[number]) => {
  const { width, height } = RATIOS[ratio];
  const short = Math.min(width, height);
  return { w: (layer.width * width) / short, h: (layer.height * height) / short };
};

describe("the logo", () => {
  it("is never smaller than a readable share of the canvas", () => {
    expect(readableLogo({ w: 0.1, h: 0.04 }, 1)).toEqual({ w: LOGO_MIN.w, h: LOGO_MIN.h });
    expect(readableLogo({ w: 0.3, h: 0.1 }, 1)).toEqual({ w: 0.3, h: 0.1 });
  });

  it("grows when a person asks for a bigger one, up to a limit", () => {
    expect(biggerLogo(undefined)).toBe(1.3);
    expect(biggerLogo(1.3)).toBe(1.69);
    expect(biggerLogo(1.9)).toBe(MAX_LOGO_SCALE);
    const big = readableLogo({ w: 0.1, h: 0.04 }, 1, 1.5);
    expect(big.w).toBeCloseTo(LOGO_MIN.w * 1.5);
  });

  it("is drawn at least its readable size in every composed layout", () => {
    for (let seed = 1; seed <= 24; seed++) {
      for (const ratio of RATIO_KEYS) {
        const logo = scene(randomComposition(seed), ratio).layers.find((layer) => layer.type === "logo");
        if (!logo) continue;
        const size = shortShare(logo, ratio);
        expect(size.h, `${seed} ${ratio}`).toBeGreaterThanOrEqual(LOGO_MIN.h - 1e-3);
      }
    }
  });

  it("grows in a template's scene without reaching the words", () => {
    const small: Scene = {
      ratio: "1:1",
      background: "#ffffff",
      layers: [
        { id: "headline", type: "text", slot: "headline", x: 0.1, y: 0.1, width: 0.8, height: 0.2, text: "Hi", style: { font: "noto-sans-kr", weight: 700, size: 0.08, minSize: 0.05, color: "#111111", align: "left", verticalAlign: "top", lineHeight: 1.1, maxLines: 2 } } as Layer,
        { id: "logo", type: "logo", slot: "logo", x: 0.05, y: 0.9, width: 0.1, height: 0.04, style: { fit: "contain", align: "left" } },
      ],
    };
    const logo = keepDesignRules(small).layers.find((layer) => layer.type === "logo")!;
    expect(logo.width).toBeGreaterThanOrEqual(LOGO_MIN.w - 1e-6);
    expect(logo.height).toBeGreaterThanOrEqual(LOGO_MIN.h - 1e-6);
    // Grown from its corner: still flush with the bottom-left where it was.
    expect(logo.x).toBeCloseTo(0.05);
    expect(logo.y + logo.height).toBeCloseTo(0.94);
  });

  it("never costs a layout its photo: a size that cannot take the bigger logo keeps the usual one", () => {
    let checked = 0;
    for (let seed = 1; seed <= 48; seed++) {
      const layout = randomComposition(seed);
      if (layout.photo.placement === "none") continue;
      for (const ratio of RATIO_KEYS) {
        for (const [language, content] of Object.entries(COPIES)) {
          if (poster(composedFallbacks(layout, "single", ratio, LOOK, content))) continue;
          for (const logoScale of [1.3, 1.69]) {
            checked++;
            const reasons = composedFallbacks(layout, "single", ratio, { ...LOOK, logoScale }, content);
            expect(poster(reasons), `${seed} ${ratio} ${language} ×${logoScale}: ${reasons.join("; ")}`).toBe(false);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("never draws a smaller logo after another \"Bigger logo\" click", () => {
    let checked = 0;
    for (let seed = 1; seed <= 32; seed++) {
      const layout = randomComposition(seed);
      for (const ratio of RATIO_KEYS) {
        for (const content of Object.values(COPIES)) {
          const widths = [1, 1.3, 1.69, 2.197].map(
            (logoScale) => scene(layout, ratio, { ...LOOK, logoScale }, content).layers.find((layer) => layer.type === "logo")?.width ?? 0,
          );
          for (let i = 1; i < widths.length; i++) {
            checked++;
            expect(widths[i]!, `${seed} ${ratio} click ${i}: ${widths.join(", ")}`).toBeGreaterThanOrEqual(widths[i - 1]! - 1e-9);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it("grows in a template's scene without reaching its photo or the rules drawn over it", () => {
    let grew = 0;
    for (const tile of galleryTiles({ logo: "1" }).tiles) {
      const base = buildScene(tile.template, tile.kind, tile.ratio, tile.look, tile.content);
      const index = base.layers.findIndex((layer) => layer.type === "logo");
      const before = base.layers[index];
      if (!before) continue;
      // What the logo keeps clear of at its drawn size: a photo, and the shapes drawn over it.
      const clear = base.layers.filter((layer, i) => ((layer.type === "image" && layer.slot === "photo") || (layer.type === "shape" && i > index)) && !overlap(layer, before));
      for (const logoScale of [1.3, 1.69]) {
        const logo = keepDesignRules(base, logoScale).layers.find((layer) => layer.type === "logo")!;
        if (logo.width > before.width + 1e-6) grew++;
        for (const layer of clear) expect(overlap(logo, layer), `${tile.testId} ×${logoScale}: logo over ${layer.id}`).toBe(false);
      }
    }
    expect(grew).toBeGreaterThan(50);
  });
});

describe("the words", () => {
  it("move toward the middle rather than leave a large empty band", () => {
    const room = { y: 0, h: 100 };
    // Anchored at the top, 30 tall: 70 would be empty below; at most 40 may be.
    const top = balancedTop("top", room, 30);
    expect(emptyBand(room, { y: top, h: 30 })).toBeLessThanOrEqual(MAX_EMPTY_BAND + 1e-9);
    expect(top).toBe(30);
    const bottom = balancedTop("bottom", room, 30);
    expect(emptyBand(room, { y: bottom, h: 30 })).toBeLessThanOrEqual(MAX_EMPTY_BAND + 1e-9);
    // A block that nearly fills its room stays at its anchor; a tiny one never passes the middle.
    expect(balancedTop("top", room, 80)).toBe(0);
    expect(balancedTop("top", room, 2)).toBe(49);
    expect(balancedTop("middle", room, 30)).toBe(35);
  });

  it("stay at their anchor in a tab, which runs from them to the canvas's edge, so it is never mostly empty colour", () => {
    let checked = 0;
    for (let seed = 1; seed <= 24; seed++) {
      for (const anchor of TEXT_ANCHORS) {
        const base = randomComposition(seed);
        const layout: Composition = { ...base, text: { ...base.text, anchor, panel: "tab" } };
        for (const ratio of RATIO_KEYS) {
          const layers = scene(layout, ratio, LOOK, COPIES.en).layers;
          const panel = layers.find((layer) => layer.id === "panel");
          if (!panel) continue;
          // What the tab holds: the words, the button, the offer and the logo inside it.
          const held = layers.filter((layer) => (layer.type === "text" || layer.type === "logo" || layer.id === "cta-button") && overlap(layer, panel));
          if (held.length === 0) continue;
          const top = Math.min(...held.map((layer) => layer.y));
          const end = Math.max(...held.map((layer) => layer.y + layer.height));
          const empty = emptyBand({ y: panel.y, h: panel.height }, { y: top, h: end - top });
          checked++;
          expect(empty, `${seed} ${anchor} ${ratio}`).toBeLessThanOrEqual(MAX_EMPTY_BAND + 1e-6);
        }
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});

describe("the badge", () => {
  it("never lies across an edge between two areas", () => {
    const field = { x: 0, y: 0, w: 50, h: 100 };
    expect(straddles({ x: 40, y: 10, w: 20, h: 20 }, [field])).toBe(true);
    expect(straddles({ x: 10, y: 10, w: 20, h: 20 }, [field])).toBe(false);
    expect(straddles({ x: 60, y: 10, w: 20, h: 20 }, [field])).toBe(false);
  });

  it("never sits on the button or the headline, on a two-colour page too", () => {
    for (let seed = 1; seed <= 24; seed++) {
      for (const background of ["duo", "diagonal", "band"] as const) {
        for (const ratio of RATIO_KEYS) {
          const layers = scene({ ...randomComposition(seed), background }, ratio).layers;
          const badge = layers.find((layer) => layer.id === "badge-shape");
          if (!badge) continue;
          const box = { x: badge.x, y: badge.y, w: badge.width, h: badge.height };
          const over = (id: string) => {
            const other = layers.find((layer) => layer.id === id);
            return other ? box.x < other.x + other.width && other.x < box.x + box.w && box.y < other.y + other.height && other.y < box.y + box.h : false;
          };
          expect(over("headline"), `${seed} ${background} ${ratio}`).toBe(false);
          expect(over("cta"), `${seed} ${background} ${ratio}`).toBe(false);
        }
      }
    }
  });

  it("keeps a long offer whole on the canvas", () => {
    const long = { ...CONTENT, badge: "Dec 1 – Dec 25, 2026" };
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      for (const ratio of RATIO_KEYS) {
        const layers = scene(randomComposition(seed), ratio, LOOK, long).layers;
        for (const id of ["badge-shape", "badge"]) {
          const part = layers.find((layer) => layer.id === id);
          if (!part) continue;
          checked++;
          expect(part.x, `${seed} ${ratio} ${id}`).toBeGreaterThanOrEqual(-1e-6);
          expect(part.x + part.width, `${seed} ${ratio} ${id}`).toBeLessThanOrEqual(1 + 1e-6);
        }
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  it("has no dot drawn inside it", () => {
    for (let seed = 1; seed <= 24; seed++) {
      for (const ratio of RATIO_KEYS) {
        const ids = scene({ ...randomComposition(seed), badge: "tag" }, ratio).layers.map((layer) => layer.id);
        expect(ids).not.toContain("badge-hole");
      }
    }
    const withHole: Scene = { ratio: "1:1", background: "#fff", layers: [{ id: "badge-hole", type: "shape", x: 0.1, y: 0.1, width: 0.02, height: 0.02, style: { fill: "#fff", radius: 0, opacity: 1 } }] };
    expect(keepDesignRules(withHole).layers).toEqual([]);
  });
});

describe("the call to action", () => {
  it("always has a visible button frame", () => {
    for (let seed = 1; seed <= 24; seed++) {
      for (const cta of ["pill", "outline", "underline", "block", "arrow", "tab"] as const) {
        const layers = scene({ ...randomComposition(seed), cta }, "1:1").layers;
        const button = layers.find((layer) => layer.id === "cta-button");
        const label = layers.find((layer) => layer.id === "cta");
        if (!label) continue;
        expect(button, `${seed} ${cta}`).toBeDefined();
        // At least as tall as its label: a frame around it, not a rule under it.
        expect(button!.height, `${seed} ${cta}`).toBeGreaterThanOrEqual(label.height - 1e-6);
      }
    }
  });

  it("gets an outline when its fill would melt into what is behind it", () => {
    const flat: Scene = {
      ratio: "1:1",
      background: "#f4f1ec",
      layers: [
        { id: "cta-button", type: "shape", x: 0.3, y: 0.8, width: 0.4, height: 0.08, style: { fill: "#f4f1ec", radius: 0.5, opacity: 1 } },
        { id: "cta", type: "text", slot: "cta", x: 0.32, y: 0.8, width: 0.36, height: 0.08, text: "Order", style: { font: "noto-sans-kr", weight: 700, size: 0.04, minSize: 0.04, color: "#141414", align: "center", verticalAlign: "middle", lineHeight: 1.1, maxLines: 1 } } as Layer,
      ],
    };
    const button = keepDesignRules(flat).layers.find((layer) => layer.id === "cta-button");
    expect(button?.type === "shape" && button.style.stroke).toBeTruthy();
    if (button?.type === "shape" && button.style.stroke) expect(contrastRatio(button.style.stroke.color, "#f4f1ec")).toBeGreaterThan(3);
  });
});

describe("the campaign's lead post", () => {
  const campaign = { languages: ["en", "hi"], channels: ["bluesky", "linkedin", "instagram", "facebook"] as never };
  const now = Date.parse("2026-12-08T12:00:00Z");
  const post = (id: string, language: string, channel: string, extra: Record<string, unknown> = {}) => ({
    id,
    language,
    channel,
    status: "draft",
    review_state: "passed",
    error_code: null,
    updated_at: "2026-12-08T11:59:00Z",
    ...extra,
  }) as never as Parameters<typeof leadOf>[1][number];

  it("is the first language's first channel, in every language", () => {
    const posts = [post("hi-bluesky", "hi", "bluesky"), post("en-linkedin", "en", "linkedin"), post("en-bluesky", "en", "bluesky")];
    expect(leadOf(campaign, posts, new Set(["en-bluesky"]), now)?.id).toBe("en-bluesky");
  });

  it("passes over a post that will never be designed, so the rest still share one design", () => {
    const shown = [post("en-bluesky", "en", "bluesky"), post("en-linkedin", "en", "linkedin", { review_state: "designing" })];
    expect(leadOf(campaign, shown, new Set(), now)?.id).toBe("en-linkedin");
    const stuck = [post("en-bluesky", "en", "bluesky", { review_state: "designing", error_code: "failed", updated_at: "2026-12-08T11:50:00Z" }), post("en-linkedin", "en", "linkedin", { review_state: "designing" })];
    expect(leadOf(campaign, stuck, new Set(), now)?.id).toBe("en-linkedin");
    const sent = [post("en-bluesky", "en", "bluesky", { status: "in_review" }), post("en-linkedin", "en", "linkedin")];
    expect(leadOf(campaign, sent, new Set(["en-bluesky", "en-linkedin"]), now)?.id).toBe("en-linkedin");
  });
});
