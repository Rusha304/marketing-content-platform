import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors } from "@/lib/brand/defaults";
import { TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { composedFallbacks } from "@/lib/design/layout/engine";
import { randomComposition } from "@/lib/design/layout/random";
import { describeComposition, type Composition } from "@/lib/design/layout/schema";
import { RATIO_KEYS, type Ratio } from "@/lib/design/scene";
import type { FrameKind, TemplateContent, TemplateLook } from "@/lib/design/template-kit";
import type { Env } from "@/lib/env-schema";

/**
 * The design gallery at /dev/gallery: every template, frame, ratio and
 * variant side by side, so designers can review them and the visual spec can
 * screenshot them. It shows only made-up copy, but it is a developer tool, so
 * it exists only in mock mode on this machine. No `server-only` here: the
 * gallery page imports the variant list too.
 */
export function galleryEnabled(e: Pick<Env, "AI_MOCK" | "APP_URL">): boolean {
  if (!e.AI_MOCK) return false;
  let host: string;
  try {
    host = new URL(e.APP_URL).hostname;
  } catch {
    return false;
  }
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** The photos scripts/gallery-photos.sh writes to .gallery-photos/, as 1.jpg to 4.jpg. */
export const GALLERY_PHOTO_COUNT = 4;

export const photoAssetId = (n: number) => `gallery-photo-${n}`;

export type GalleryLang = "en" | "ko";
export type GalleryKit = "default" | "studio";

export const GALLERY_KITS: Record<GalleryKit, BrandColors> = {
  default: DEFAULT_COLORS,
  // A muted, editorial kit, to check designs hold up on a warm off-white.
  studio: { primary: "#1f4e5f", secondary: "#8a9a8c", accent: "#c8553d", background: "#faf7f2", text: "#1b2326" },
};

/** A Seoul creative studio's spring sale: copy of a realistic length in both languages. */
const COPY: Record<GalleryLang, Omit<TemplateContent, "photo">> = {
  en: {
    headline: "A desk you can come back to, at a spring price",
    subhead: "Try the Pro plan for KRW 49,000 a month, now 20% off until March 31.",
    body: "Window seats, quiet call rooms and coffee that keeps up with your deadlines.",
    cta: "Book a desk",
    badge: "20% off",
  },
  ko: {
    headline: "다시 찾고 싶은 내 자리, 봄 가격으로",
    subhead: "프로 플랜을 월 49,000원에 만나 보세요. 3월 31일까지 20% 할인해 드려요.",
    body: "창가 자리와 조용한 통화실, 마감까지 함께하는 커피가 기다립니다.",
    cta: "자리 예약하기",
    badge: "20% 할인",
  },
};

export interface GalleryTile {
  testId: string;
  template: TemplateKey;
  kind: FrameKind;
  ratio: Ratio;
  photo: boolean;
  lang: GalleryLang;
  kit: GalleryKit;
  /** The photo's asset id when `photo` is on. */
  photoId: string | null;
  look: TemplateLook;
  content: TemplateContent;
}

/** Ratios hold ":" and sometimes ".", which make awkward file names: "1:1" becomes "1x1". */
export const ratioSlug = (ratio: Ratio) => ratio.replace(":", "x");

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Splits "a,b" into a set, or null when the parameter is absent (no narrowing). */
function pick(value: string | string[] | undefined): Set<string> | null {
  const raw = one(value);
  if (raw === undefined || raw.trim() === "") return null;
  return new Set(raw.split(",").map((part) => part.trim()));
}

/** A yes/no parameter: "1", "yes" and "true" are yes, "0", "no" and "false" are no. */
function flagSet(value: string | string[] | undefined): Set<boolean> | null {
  const parts = pick(value);
  if (!parts) return null;
  const result = new Set<boolean>();
  for (const part of parts) {
    if (["1", "yes", "true", "photo"].includes(part)) result.add(true);
    if (["0", "no", "false", "nophoto"].includes(part)) result.add(false);
  }
  return result;
}

export type GalleryParams = Record<string, string | string[] | undefined>;

/**
 * Every tile the query asks for. Each parameter narrows one axis and takes a
 * comma-separated list: template, kind (single, cover, content, closing),
 * ratio, photo (1/0), lang (en/ko). kit picks one kit (default or studio),
 * and logo=1 draws a stand-in logo.
 */
export function galleryTiles(params: GalleryParams): { kit: GalleryKit; logo: boolean; tiles: GalleryTile[] } {
  const kit: GalleryKit = one(params.kit) === "studio" ? "studio" : "default";
  const logo = ["1", "yes", "true"].includes(one(params.logo) ?? "");
  const templates = pick(params.template);
  const kinds = pick(params.kind);
  const ratios = pick(params.ratio);
  const photos = flagSet(params.photo);
  const langs = pick(params.lang);
  const look: TemplateLook = { colors: GALLERY_KITS[kit], fonts: DEFAULT_FONTS, hasLogo: logo };

  const tiles: GalleryTile[] = [];
  TEMPLATE_KEYS.forEach((template, index) => {
    if (templates && !templates.has(template)) return;
    // Only a carousel has more than one frame; its single frame is not a design of its own.
    const frames: FrameKind[] = template === "carousel" ? ["cover", "content", "closing"] : ["single"];
    // Each template gets its own photo, so the grid is not one picture repeated.
    const photoId = photoAssetId((index % GALLERY_PHOTO_COUNT) + 1);
    for (const kind of frames) {
      if (kinds && !kinds.has(kind)) continue;
      for (const ratio of RATIO_KEYS) {
        // Accept both "1:1" and the file-name form "1x1".
        if (ratios && !ratios.has(ratio) && !ratios.has(ratioSlug(ratio))) continue;
        for (const photo of [true, false]) {
          if (photos && !photos.has(photo)) continue;
          for (const lang of ["en", "ko"] as const) {
            if (langs && !langs.has(lang)) continue;
            tiles.push({
              testId: `tile-${template}-${kind}-${ratioSlug(ratio)}-${photo ? "photo" : "nophoto"}-${lang}-${kit}`,
              template,
              kind,
              ratio,
              photo,
              lang,
              kit,
              photoId: photo ? photoId : null,
              look,
              content: { ...COPY[lang], photo: photo ? photoId : null },
            });
          }
        }
      }
    }
  });
  return { kit, logo, tiles };
}

/** One composed layout in the layout gallery (/dev/gallery/layouts). */
export interface LayoutTile {
  testId: string;
  /** The seed the composition was drawn from, so a tile can be found again. */
  seed: number;
  layout: Composition;
  /** The composition in words, and anything the engine had to give way on. */
  caption: string;
  fallbacks: string[];
  kind: FrameKind;
  ratio: Ratio;
  lang: GalleryLang;
  photoId: string | null;
  look: TemplateLook;
  content: TemplateContent;
}

/** Short copy, as most real posts have: a headline of a few words, so posters can be judged with it too. */
/** A headline of a word or two, the only kind outlined letters are drawn for (copy=tiny). */
const TINY: Record<GalleryLang, Omit<TemplateContent, "photo">> = {
  en: { headline: "Spring desks", subhead: "Pro plan, 20% off until March 31", body: "Window seats and quiet call rooms.", cta: "Book a desk", badge: "20% off" },
  ko: { headline: "봄, 새 자리", subhead: "3월 31일까지 프로 플랜 20% 할인", body: "창가 자리와 조용한 통화실.", cta: "자리 예약하기", badge: "20% 할인" },
};

const SHORT: Record<GalleryLang, Omit<TemplateContent, "photo">> = {
  en: { headline: "Spring desks are here", subhead: "Pro plan, 20% off until March 31", body: "Window seats and quiet call rooms.", cta: "Book a desk", badge: "20% off" },
  ko: { headline: "봄, 새 자리", subhead: "3월 31일까지 프로 플랜 20% 할인", body: "창가 자리와 조용한 통화실.", cta: "자리 예약하기", badge: "20% 할인" },
};

/** The words a frame of this kind shows. */
function frameCopy(kind: FrameKind, lang: GalleryLang, length: "long" | "short" | "tiny" = "long"): Omit<TemplateContent, "photo"> {
  const copy = (length === "tiny" ? TINY : length === "short" ? SHORT : COPY)[lang];
  if (kind === "single") return { ...copy, body: "" };
  if (kind === "cover") return { ...copy, body: "", cta: "" };
  if (kind === "content") return { ...copy, subhead: "", cta: "", badge: null };
  return { ...copy, subhead: "", badge: null };
}

/**
 * Seeded random compositions, so the variety of the layout engine can be
 * judged by eye: `count` compositions (24 by default, at most 96) from
 * `seed` on, in each ratio asked for. kind=carousel shows each as cover,
 * content and closing slides; photo=0 draws the stand-in for a missing
 * photo; typo=1 draws typographic compositions only (no photo place);
 * copy=short sets a short headline and copy=tiny one of a word or two; lang, kit and logo work as on the main
 * gallery.
 */
export function layoutTiles(params: GalleryParams): { kit: GalleryKit; logo: boolean; tiles: LayoutTile[] } {
  const kit: GalleryKit = one(params.kit) === "studio" ? "studio" : "default";
  const logo = !["0", "no", "false"].includes(one(params.logo) ?? "");
  const start = Math.max(0, Math.min(9999, Number.parseInt(one(params.seed) ?? "1", 10) || 1));
  const count = Math.max(1, Math.min(96, Number.parseInt(one(params.count) ?? "24", 10) || 24));
  const ratios = pick(params.ratio);
  const photos = flagSet(params.photo);
  const lang: GalleryLang = one(params.lang) === "ko" ? "ko" : "en";
  const kinds: FrameKind[] = one(params.kind) === "carousel" ? ["cover", "content", "closing"] : ["single"];
  const look: TemplateLook = { colors: GALLERY_KITS[kit], fonts: DEFAULT_FONTS, hasLogo: logo };
  const withPhoto = !(photos && !photos.has(true));
  const typographic = ["1", "yes", "true"].includes(one(params.typo) ?? "");
  const length = one(params.copy) === "short" ? "short" : one(params.copy) === "tiny" ? "tiny" : "long";

  const tiles: LayoutTile[] = [];
  for (let seed = start; seed < start + count; seed += 1) {
    const layout = randomComposition(seed, typographic ? { photo: false } : {});
    const photoId = withPhoto ? photoAssetId((seed % GALLERY_PHOTO_COUNT) + 1) : null;
    for (const ratio of RATIO_KEYS) {
      if (ratios && !ratios.has(ratio) && !ratios.has(ratioSlug(ratio))) continue;
      for (const kind of kinds) {
        const content: TemplateContent = { ...frameCopy(kind, lang, length), photo: photoId };
        tiles.push({
          testId: `layout-${seed}-${kind}-${ratioSlug(ratio)}`,
          seed,
          layout,
          caption: describeComposition(layout),
          fallbacks: composedFallbacks(layout, kind, ratio, look, content),
          kind,
          ratio,
          lang,
          photoId,
          look,
          content,
        });
      }
    }
  }
  return { kit, logo, tiles };
}
