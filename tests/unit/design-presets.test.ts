import { describe, expect, it } from "vitest";
import { DEFAULT_FONTS, type BrandColors } from "@/lib/brand/defaults";
import { buildComposed, composedFallbacks, drawableLayout } from "@/lib/design/layout/engine";
import { nearestPreset, presetComposition, presetFits } from "@/lib/design/layout/presets";
import { compositionKey, lookKey, lookOfKey, PRESETS, type Preset } from "@/lib/design/layout/schema";
import { RATIO_KEYS, type Layer, type Ratio } from "@/lib/design/scene";
import type { FrameKind, TemplateContent, TemplateLook } from "@/lib/design/template-kit";

const PHOTO = "5b0f4c1e-2a6d-4f3b-9c8e-1d2e3f4a5b6c";
const KINDS: FrameKind[] = ["single", "cover", "content", "closing"];
const COLORS: BrandColors = { primary: "#b4235a", secondary: "#f3c6d3", accent: "#1d1d1f", background: "#fbf3ee", text: "#231a1e" };
const LOOK: TemplateLook = { colors: COLORS, fonts: DEFAULT_FONTS, hasLogo: true };

const COPY: Record<string, Omit<TemplateContent, "photo">> = {
  en: { headline: "Sleep in something softer", subhead: "Our cotton-modal pajama sets, now 30% off through Sunday.", body: "Soft, breathable and made to last.", cta: "Shop the sale", badge: "30% off" },
  ko: { headline: "피부가 먼저 아는 수분 크림", subhead: "12월 31일까지 본품 구매 시 미니 세럼을 함께 드려요.", body: "가볍게 스며드는 크림.", cta: "지금 만나보기", badge: "20% 할인" },
  hi: { headline: "त्योहार की नई कलेक्शन आ गई है", subhead: "सभी कुर्तों पर 25% की छूट, रविवार तक।", body: "नए रंग, नए डिज़ाइन।", cta: "अभी खरीदें", badge: "25% छूट" },
  ja: { headline: "肌がよろこぶ、冬の保湿", subhead: "12月31日まで、本品のご購入でミニ美容液をプレゼント。", body: "すっとなじむクリーム。", cta: "今すぐ見る", badge: "20%オフ" },
};

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box, slack = 0.002) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > slack && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > slack;
const layer = (layers: Layer[], id: string) => layers.find((item) => item.id === id);

interface Case {
  preset: Preset;
  ratio: Ratio;
  kind: FrameKind;
  lang: string;
  photo: "studio" | "cutout" | "none";
  offer: boolean;
}

function cases(): Case[] {
  const out: Case[] = [];
  for (const preset of PRESETS)
    for (const ratio of RATIO_KEYS)
      for (const kind of KINDS)
        for (const lang of Object.keys(COPY))
          for (const photo of ["studio", "cutout", "none"] as const)
            for (const offer of [true, false]) {
              if (!presetFits(preset, { picture: photo !== "none", cutout: photo === "cutout", offer })) continue;
              out.push({ preset, ratio, kind, lang, photo, offer });
            }
  return out;
}

function draw(c: Case) {
  const layout = presetComposition(c.preset, { offer: c.offer, picture: c.photo !== "none", headlineLength: Array.from(COPY[c.lang]!.headline).length });
  const content: TemplateContent = { ...COPY[c.lang]!, badge: c.offer ? COPY[c.lang]!.badge : null, photo: c.photo === "none" ? null : PHOTO, photoCutout: c.photo === "cutout" };
  const built = buildComposed(layout, c.kind, c.ratio, LOOK, content);
  return { layout, content, layers: built.layers.filter((item): item is Layer => item !== null) };
}

describe("ad layouts (presets)", () => {
  const all = cases();

  it("covers every preset at every size, frame and language", () => {
    expect(new Set(all.map((c) => c.preset)).size).toBe(PRESETS.length);
    expect(all.length).toBeGreaterThan(500);
  });

  it("never puts a badge on the photo, the headline, the button or the logo", () => {
    for (const c of all) {
      const { layers } = draw(c);
      const badge = layer(layers, "badge-shape") ?? layer(layers, "badge");
      if (!badge) continue;
      const blockers = ["photo", "headline", "cta-button", "cta", "logo"].flatMap((id) => {
        const found = layer(layers, id);
        return found && found !== badge ? [found] : [];
      });
      for (const other of blockers) {
        // A full-bleed photo is the page itself; there the offer sits with the words, off the headline and button.
        if (other.id === "photo" && other.width > 0.99 && other.height > 0.99) continue;
        expect(overlaps(badge, other), `${c.preset} ${c.ratio} ${c.kind} ${c.lang} ${c.photo}: badge on ${other.id}`).toBe(false);
      }
    }
  });

  it("keeps the offer in the words when there is one, on the cover and a single image", () => {
    for (const c of all.filter((item) => item.offer && (item.kind === "single" || item.kind === "cover"))) {
      const { layers } = draw(c);
      expect(layer(layers, "badge"), `${c.preset} ${c.ratio} ${c.kind} ${c.lang}`).toBeDefined();
    }
  });

  it("draws the whole button and a logo, inside the canvas", () => {
    for (const c of all) {
      const { layers } = draw(c);
      for (const item of layers) {
        if (!["headline", "subhead", "cta", "cta-button", "badge", "logo"].includes(item.id)) continue;
        expect(item.x, `${c.preset} ${c.ratio} ${c.kind} ${item.id}`).toBeGreaterThanOrEqual(-1e-6);
        expect(item.y).toBeGreaterThanOrEqual(-1e-6);
        expect(item.x + item.width).toBeLessThanOrEqual(1 + 1e-6);
        expect(item.y + item.height).toBeLessThanOrEqual(1 + 1e-6);
      }
      if (c.kind !== "content") expect(layer(layers, "logo"), `${c.preset} ${c.ratio} ${c.kind}`).toBeDefined();
    }
  });

  it("draws a cutout whole and free-standing, and never boxes a studio shot on a coloured page", () => {
    for (const c of all.filter((item) => item.photo !== "none" && (item.kind === "single" || item.kind === "cover"))) {
      const { layers } = draw(c);
      const photo = layer(layers, "photo");
      if (!photo || photo.type !== "image") continue;
      if (c.preset === "cutout") {
        expect(photo.style.fit, `${c.ratio}`).toBe("contain");
        expect(photo.style.clip).toBeUndefined();
        expect(photo.style.radius ?? 0).toBe(0);
      } else {
        // An edge-to-edge photo: it touches at least one side of the canvas, never a card floating in the page.
        const touches = photo.x < 0.01 || photo.y < 0.01 || photo.x + photo.width > 0.99 || photo.y + photo.height > 0.99;
        expect(touches, `${c.preset} ${c.ratio} ${c.lang}`).toBe(true);
        expect(photo.style.radius ?? 0).toBe(0);
      }
      expect(layer(layers, "photo-frame")).toBeUndefined();
    }
  });

  it("draws a cutout layout with a plain studio shot edge to edge", () => {
    const layout = presetComposition("cutout");
    for (const ratio of RATIO_KEYS) {
      expect(drawableLayout(layout, ratio, { photo: PHOTO, photoCutout: false }).photo.shape).toBe("rect");
      expect(drawableLayout(layout, ratio, { photo: PHOTO, photoCutout: true }).photo.shape).toBe("cutout");
    }
  });

  it("draws the chosen layout, not a plain poster, at every size", () => {
    const plain = all
      .filter((item) => item.kind === "single")
      .filter((c) => {
        const { layout, content } = draw(c);
        // As the pipeline judges a layout crammed (lib/jobs/handlers/pipeline.ts): a plain poster, or the smallest words.
        return composedFallbacks(layout, c.kind, c.ratio, LOOK, content).some((reason) => reason.includes("plain poster") || reason.includes("words level 2"));
      })
      .map((c) => `${c.preset} ${c.ratio} ${c.lang} ${c.photo}${c.offer ? " offer" : ""}`);
    expect(plain).toEqual([]);
  });

  it("keys a layout by the arrangement drawn, never by the preset's name", () => {
    const keys = PRESETS.map((preset) => presetComposition(preset));
    // Look-alikes share a look (the poster's strip and the caption's both read as a photo band), so they count as one.
    expect(new Set(keys.map(lookKey)).size).toBeGreaterThanOrEqual(PRESETS.length - 1);
    for (const layout of keys) {
      expect(lookOfKey(compositionKey(layout))).toBe(lookKey(layout));
      // Nine parts, the cta last (a key once ended with the preset's name).
      expect(compositionKey(layout).split("/")).toHaveLength(layout.photo.fit ? 10 : 9);
    }
    // Keys stored with a preset's name still read as their arrangement.
    const split = presetComposition("split");
    expect(lookOfKey(`${compositionKey(split)}/split`)).toBe(lookKey(split));
  });

  it("gives split, caption, luxe and cutout arrangements of their own at every size", () => {
    // Where the photo is, its frame, where the words sit and how: never only a photo's size.
    const drawn = (preset: "split" | "caption" | "luxe" | "cutout", ratio: (typeof RATIO_KEYS)[number], badge: string | null, mirror: boolean) => {
      const layout = drawableLayout(presetComposition(preset, { mirror }), ratio, { photo: PHOTO, photoCutout: true, badge });
      return [layout.photo.placement, layout.photo.shape, layout.text.anchor, layout.text.align, layout.text.headline].join("/");
    };
    for (const ratio of RATIO_KEYS) {
      for (const badge of [null, "30% off"]) {
        for (const mirror of [false, true]) {
          const arrangements = (["split", "caption", "luxe", "cutout"] as const).map((preset) => drawn(preset, ratio, badge, mirror));
          expect(new Set(arrangements).size, `${ratio} ${badge} ${mirror}`).toBe(4);
        }
      }
    }
  });

  it("shows a product photo whole in split, luxe and the poster's strip", () => {
    for (const preset of ["split", "luxe", "poster"] as const) expect(presetComposition(preset, { product: true }).photo.fit).toBe("contain");
    expect(presetComposition("split").photo.fit).toBeUndefined();
    expect(presetFits("caption", { picture: true, cutout: false, offer: false, product: true })).toBe(false);
  });

  it("only offers a preset the post can carry", () => {
    expect(presetFits("cutout", { picture: true, cutout: false, offer: true })).toBe(false);
    expect(presetFits("poster", { picture: false, cutout: false, offer: false })).toBe(false);
    expect(presetFits("statement", { picture: false, cutout: false, offer: false })).toBe(true);
    // Words over a full-bleed product shot would cover the product: a product photo goes to another layout.
    expect(presetFits("hero", { picture: true, cutout: false, offer: false, product: true })).toBe(false);
    // Nor a caption, whose wide crop would cut it: it is shown whole beside the words.
    expect(nearestPreset(presetComposition("hero"), { picture: true, cutout: false, offer: false, product: true })).toBe("split");
    expect(nearestPreset(presetComposition("hero"), { picture: false, cutout: false, offer: false })).toBe("statement");
    expect(nearestPreset({ photo: { placement: "inset", shape: "rounded", scale: 0.7, tilt: 0 }, badge: "burst" }, { picture: true, cutout: false, offer: true })).toBe("split");
  });
});
