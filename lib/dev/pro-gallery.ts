import type { BrandColors, BrandFonts } from "@/lib/brand/defaults";
import type { ArtDirection } from "@/lib/design/art-schema";
import { DESIGN_VERSION, type DesignDoc } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
import { PRESET_MODES, PRESET_TEMPLATE, presetComposition, presetFits } from "@/lib/design/layout/presets";
import { PRESETS, type Preset } from "@/lib/design/layout/schema";
import type { Ratio } from "@/lib/design/scene";

/**
 * The ad layouts' gallery (/dev/gallery/pro): each preset with realistic
 * posts for different businesses and languages, drawn through composeScene
 * exactly as a campaign draws them (art direction and the design rules
 * included). Made-up copy and local stand-in photos only; mock mode on this
 * machine only, like the other galleries.
 */

export const PRO_PHOTOS = { studio: "gallery-studio", cutout: "gallery-cutout", lifestyle: "gallery-lifestyle" } as const;

interface Sample {
  name: string;
  language: string;
  colors: BrandColors;
  fonts: BrandFonts;
  photo: string | null;
  cutout: boolean;
  headline: string;
  subline: string;
  cta: string;
  badge: string | null;
}

export const PRO_SAMPLES: Sample[] = [
  {
    name: "pajama sale (studio shot)",
    language: "en",
    colors: { primary: "#b4235a", secondary: "#f3c6d3", accent: "#1d1d1f", background: "#fbf3ee", text: "#231a1e" },
    fonts: { heading: "fraunces", body: "noto-sans-kr" },
    photo: PRO_PHOTOS.studio,
    cutout: false,
    headline: "Sleep in something softer",
    subline: "Our cotton-modal pajama sets, now 30% off through Sunday.",
    cta: "Shop the sale",
    badge: "30% off",
  },
  {
    name: "pajama sale (cutout)",
    language: "en",
    colors: { primary: "#b4235a", secondary: "#f3c6d3", accent: "#1d1d1f", background: "#fbf3ee", text: "#231a1e" },
    fonts: { heading: "fraunces", body: "noto-sans-kr" },
    photo: PRO_PHOTOS.cutout,
    cutout: true,
    headline: "Sleep in something softer",
    subline: "Our cotton-modal pajama sets, now 30% off through Sunday.",
    cta: "Shop the sale",
    badge: "30% off",
  },
  {
    name: "bakery (lifestyle photo)",
    language: "en",
    colors: { primary: "#7a3e1d", secondary: "#e9c99a", accent: "#d9822b", background: "#fff8ef", text: "#2b1a10" },
    fonts: { heading: "gowun-dodum", body: "gowun-dodum" },
    photo: PRO_PHOTOS.lifestyle,
    cutout: false,
    headline: "Fresh from the oven at 7am",
    subline: "Two croissants and a coffee for $6.50, weekdays before ten.",
    cta: "Find the bakery",
    badge: "$6.50",
  },
  {
    name: "insurer awareness (no photo)",
    language: "en",
    colors: { primary: "#0b3d5c", secondary: "#9cc3d5", accent: "#f2b134", background: "#f5f8fa", text: "#0e1b24" },
    fonts: { heading: "ibm-plex-sans-kr", body: "ibm-plex-sans-kr" },
    photo: null,
    cutout: false,
    headline: "Is your home covered for floods?",
    subline: "Most policies leave water damage out. Check yours in two minutes.",
    cta: "Check my cover",
    badge: null,
  },
  {
    name: "Korean cosmetics",
    language: "ko",
    colors: { primary: "#2f4a3a", secondary: "#cfe0c3", accent: "#e0644f", background: "#f7f4ee", text: "#1c2420" },
    fonts: { heading: "nanum-myeongjo", body: "noto-sans-kr" },
    photo: PRO_PHOTOS.cutout,
    cutout: true,
    headline: "피부가 먼저 아는 수분 크림",
    subline: "12월 31일까지 본품 구매 시 미니 세럼을 함께 드려요.",
    cta: "지금 만나보기",
    badge: "20% 할인",
  },
  {
    name: "Hindi clothing retailer",
    language: "hi",
    colors: { primary: "#c2410c", secondary: "#fde3c8", accent: "#14532d", background: "#fffaf3", text: "#1f140c" },
    fonts: { heading: "bricolage-grotesque", body: "noto-sans-kr" },
    photo: PRO_PHOTOS.lifestyle,
    cutout: false,
    headline: "त्योहार की नई कलेक्शन आ गई है",
    subline: "सभी कुर्तों पर 25% की छूट, रविवार तक।",
    cta: "अभी खरीदें",
    badge: "25% छूट",
  },
];

export interface ProTile {
  testId: string;
  preset: Preset;
  sample: string;
  ratio: Ratio;
  doc: DesignDoc;
  inputs: DesignInputs;
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const set = (value: string | string[] | undefined) => {
  const raw = one(value);
  return raw ? new Set(raw.split(",").map((part) => part.trim())) : null;
};

/** Every preset with every sample it fits, at the ratios asked for (?preset=, sample= index, ratio=). */
export function proTiles(params: Record<string, string | string[] | undefined>): ProTile[] {
  const presets = set(params.preset);
  const samples = set(params.sample);
  const ratios = (set(params.ratio) ?? new Set(["1:1", "4:5", "9:16"])) as Set<Ratio>;
  const tiles: ProTile[] = [];
  PRESETS.forEach((preset) => {
    if (presets && !presets.has(preset)) return;
    PRO_SAMPLES.forEach((sample, index) => {
      if (samples && !samples.has(String(index))) return;
      const needs = { picture: sample.photo !== null, cutout: sample.cutout, offer: sample.badge !== null, product: sample.photo !== PRO_PHOTOS.lifestyle && sample.photo !== null };
      if (!presetFits(preset, needs)) return;
      const layout = presetComposition(preset, { mirror: index % 2 === 1, seed: index * 37, offer: needs.offer, picture: needs.picture, headlineLength: Array.from(sample.headline).length });
      const art = {
        mode: PRESET_MODES[preset][index % PRESET_MODES[preset].length]!,
        accent: "accent",
        fonts: "brand",
        decor: "minimal",
        seed: index,
        mirror: false,
        photo: "natural",
        logo: "auto",
        background: null,
        extras: [],
      } satisfies ArtDirection;
      const doc: DesignDoc = { version: DESIGN_VERSION, template: PRESET_TEMPLATE[preset], text: {}, frames: {}, art, layout };
      for (const ratio of ratios) {
        const inputs: DesignInputs = {
          post: {
            format: "single",
            language: sample.language,
            headline: sample.headline,
            caption: sample.subline,
            cta: sample.cta,
            slides: [],
            assetId: sample.photo,
            imageText: { headline: sample.headline, subline: sample.subline, cta: sample.cta, badge: sample.badge },
          },
          badge: sample.badge,
          brand: { colors: sample.colors, fonts: sample.fonts, hasLogo: true, logoTone: "dark" },
          placeholder: (field) => `[${field}]`,
          ...(sample.cutout && sample.photo ? { photoCutouts: [sample.photo] } : {}),
        };
        tiles.push({ testId: `pro-${preset}-${index}-${ratio.replace(":", "x")}`, preset, sample: sample.name, ratio, doc, inputs });
      }
    });
  });
  return tiles;
}
