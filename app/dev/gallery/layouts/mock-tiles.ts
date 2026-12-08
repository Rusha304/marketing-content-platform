import "server-only";
import { mockDesign, sanitizeDesign, type DesignBrief } from "@/lib/ai/pipeline";
import type { PostDraft } from "@/lib/ai/schemas";
import type { BrandColors } from "@/lib/brand/defaults";
import type { EffectiveLook } from "@/lib/brand/look";
import type { GenerationContext } from "@/lib/campaigns/context";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import { artLook } from "@/lib/design/art";
import { composedFallbacks } from "@/lib/design/layout/engine";
import { RATIO_KEYS } from "@/lib/design/scene";
import type { TemplateContent } from "@/lib/design/template-kit";
import { GALLERY_PHOTO_COUNT, photoAssetId, ratioSlug, type GalleryParams, type LayoutTile } from "@/lib/dev/gallery";

/**
 * The offline art director's choices for a few made-up campaigns, drawn as a
 * demo in mock mode would draw them: mockDesign's answer, made safe by
 * sanitizeDesign, in the colours and fonts its art direction picks. So what a
 * mock-mode campaign looks like can be judged by eye (?mock=1).
 */

interface FakeCampaign {
  id: string;
  name: string;
  tone: "playful" | "warm" | "professional" | "bold";
  colors: BrandColors;
  fonts: EffectiveLook["fonts"];
  /** Whether the campaign has photos to offer (else the director goes typographic or asks for illustrations). */
  photos: boolean;
  copy: { headline: string; subline: string; cta: string; badge: string | null }[];
}

const CAMPAIGNS: FakeCampaign[] = [
  {
    id: "00000000-0000-4000-8000-000000000101",
    name: "Lumière serum launch",
    tone: "warm",
    colors: { primary: "#8c2a46", secondary: "#e3b5c2", accent: "#2a6f8c", background: "#fff7f8", text: "#2b1a20" },
    fonts: { heading: "fraunces", body: "noto-sans-kr" },
    photos: true,
    copy: [
      { headline: "Lumière serum launch", subline: "Brighter skin in four weeks, with vitamin C", cta: "Shop now", badge: "₩39,000" },
      { headline: "Glow, bottled", subline: "Our first serum is here", cta: "Discover", badge: null },
      { headline: "Your skin, four weeks from now", subline: "Free shipping on orders over ₩50,000", cta: "Learn more", badge: "New" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000102",
    name: "Northstar Mutual dividend",
    tone: "professional",
    colors: { primary: "#0b3d91", secondary: "#5b7bb5", accent: "#e8a33d", background: "#ffffff", text: "#13213c" },
    fonts: { heading: "fraunces", body: "noto-sans-kr" },
    photos: false,
    copy: [
      { headline: "Northstar Mutual dividend", subline: "Quarterly payouts, now paid automatically", cta: "Learn more", badge: "4.2% yield" },
      { headline: "Steady, by design", subline: "A fund built for the long run", cta: "See the fund", badge: null },
      { headline: "Plan the next ten years", subline: "Talk to an adviser this week, at no cost", cta: "Book a call", badge: null },
      { headline: "Grow steady", subline: "Dividends paid every quarter", cta: "Learn more", badge: null },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000103",
    name: "Studio Ondo spring",
    tone: "playful",
    colors: { primary: "#1f4e5f", secondary: "#8a9a8c", accent: "#c8553d", background: "#faf7f2", text: "#1b2326" },
    fonts: { heading: "fraunces", body: "noto-sans-kr" },
    photos: true,
    copy: [
      { headline: "A desk you can come back to, at a spring price", subline: "Try the Pro plan for KRW 49,000 a month, now 20% off until March 31.", cta: "Book a desk", badge: "20% off" },
      { headline: "Window seats are back", subline: "Quiet rooms, fast Wi-Fi, good coffee", cta: "Book a desk", badge: null },
      { headline: "Spring at Ondo", subline: "Three new studios open this month", cta: "Take a tour", badge: "20% off" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000104",
    name: "Hanok Roasters cold brew",
    tone: "bold",
    colors: { primary: "#3b2416", secondary: "#c9a27e", accent: "#e07a2f", background: "#fbf4ea", text: "#24160d" },
    fonts: { heading: "fraunces", body: "noto-sans-kr" },
    photos: true,
    copy: [
      { headline: "Cold brew is back", subline: "Steeped for 18 hours, poured all summer", cta: "Order ahead", badge: "1+1" },
      { headline: "Summer in a cup", subline: "Three new single-origin brews", cta: "See the menu", badge: null },
      { headline: "Slow coffee, fast mornings", subline: "Order ahead and skip the line", cta: "Order now", badge: "Free shot" },
    ],
  },
];

const POSTS_PER_CAMPAIGN = 8;

function contextFor(campaign: FakeCampaign): GenerationContext {
  const assets = campaign.photos
    ? Array.from({ length: GALLERY_PHOTO_COUNT }, (_, i) => ({ id: photoAssetId(i + 1), description: "A product or lifestyle photo", role: "product", focus: { x: 0.5, y: 0.5 }, colors: [] }))
    : [];
  return {
    campaign: {
      id: campaign.id,
      workspaceId: "00000000-0000-4000-8000-000000000100",
      name: campaign.name,
      audience: "People who follow the brand",
      objective: "launch",
      objectiveDetails: null,
      desiredAction: "buy",
      targetUrl: null,
      keyMessage: null,
      channels: ["instagram"],
      languages: ["en"],
      contentType: "promotional",
      tone: campaign.tone,
      excludedFactIds: [],
      excludedAttributes: [],
    },
    facts: [],
    excluded: [],
    chunks: [],
    style: null,
    voiceNotes: "",
    assets,
    backgrounds: [],
    missing: [],
    supplied: [],
    limits: CHANNEL_LIMITS,
  } as GenerationContext;
}

/** Every post of every made-up campaign, designed by the offline art director, in each ratio asked for. */
export function mockTiles(params: GalleryParams): LayoutTile[] {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const ratioParam = one(params.ratio);
  const ratios = ratioParam ? new Set(ratioParam.split(",").map((part) => part.trim())) : null;
  const only = one(params.campaign);
  const tiles: LayoutTile[] = [];
  CAMPAIGNS.forEach((campaign, c) => {
    if (only && !campaign.name.toLowerCase().includes(only.toLowerCase())) return;
    const context = contextFor(campaign);
    const look: EffectiveLook = { colors: campaign.colors, fonts: campaign.fonts, from: "kit", mood: [], imagery: "", logoTone: "dark" };
    for (let index = 0; index < POSTS_PER_CAMPAIGN; index++) {
      const copy = campaign.copy[index % campaign.copy.length]!;
      const post: PostDraft = {
        channel: "instagram",
        language: "en",
        format: "single",
        headline: copy.headline,
        caption: copy.subline,
        cta: copy.cta,
        link: null,
        hashtags: [],
        claims: [],
        templateKey: "announcement",
        assetId: null,
        imageText: { headline: copy.headline, subline: copy.subline, cta: copy.cta, badge: copy.badge },
      } as PostDraft;
      const brief: DesignBrief = { post, index, context, look, hasLogo: true, hasOffer: copy.badge !== null, avoid: [] };
      const choice = sanitizeDesign(mockDesign(brief), brief);
      const art = { ...choice.art, mirror: false, logo: "auto" as const, decor: "geometric" as const, extras: [], background: null };
      const kit = artLook({ colors: campaign.colors, fonts: campaign.fonts, hasLogo: true, logoTone: "dark" }, art);
      const content: TemplateContent = { headline: copy.headline, subhead: copy.subline, body: "", cta: copy.cta, badge: copy.badge, photo: choice.photo };
      for (const ratio of RATIO_KEYS) {
        if (ratios && !ratios.has(ratio) && !ratios.has(ratioSlug(ratio))) continue;
        tiles.push({
          testId: `mock-${c}-${index}-${ratioSlug(ratio)}`,
          seed: index,
          layout: choice.layout,
          caption: `${campaign.name} #${index} (${art.mode}, ${art.fonts}): ${choice.rationale.replace(/^Offline layout /, "")}`,
          fallbacks: composedFallbacks(choice.layout, "single", ratio, kit, content),
          kind: "single",
          ratio,
          lang: "en",
          photoId: choice.photo,
          look: kit,
          content,
        });
      }
    }
  });
  return tiles;
}
