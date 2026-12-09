import { describe, expect, it } from "vitest";
import { illustrationPrompt, makeIllustration, mockBackgrounds, mockBrandReading, mockIllustration, mockSuggestion } from "@/lib/ai/brand";
import {
  ART_DIRECTOR_INSTRUCTIONS,
  designPrompt,
  mockDesign,
  mockReview,
  NO_BADGE,
  passes,
  REVIEW_INSTRUCTIONS,
  reviewPrompt,
  retiredComposition,
  sanitizeDesign,
  sanitizeLayout,
  type DesignBrief,
  type ReviewInput,
} from "@/lib/ai/pipeline";
import { ArtAnswer, BrandReading, CampaignSuggestionAnswer, ReviewVerdict, type LayoutAnswer, type PostDraft } from "@/lib/ai/schemas";
import type { EffectiveLook } from "@/lib/brand/look";
import type { GenerationContext } from "@/lib/campaigns/context";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import type { ServiceClient } from "@/lib/db/service";
import { ArtDirection } from "@/lib/design/art-schema";
import {
  BACKGROUND_STYLES,
  BADGE_STYLES,
  Composition,
  compositionKey,
  CTA_STYLES,
  describeComposition,
  HEADLINE_STYLES,
  MOTIF_PLACES,
  MOTIFS,
  PHOTO_PLACEMENTS,
  PHOTO_SHAPES,
  TEXT_ANCHORS,
  TEXT_PANELS,
  TEXT_SCALES,
} from "@/lib/design/layout/schema";
import { missingFields } from "@/lib/facts/checklist";
import { excludedMentions } from "@/lib/jobs/handlers/campaign";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LOOK: EffectiveLook = {
  colors: { primary: "#0b3d91", secondary: "#5b7bb5", accent: "#e8a33d", background: "#ffffff", text: "#13213c" },
  fonts: { heading: "fraunces", body: "noto-sans-kr" },
  from: "ai",
  mood: ["trustworthy"],
  imagery: "",
  logoTone: "dark",
};

function context(extra: Partial<GenerationContext> = {}): GenerationContext {
  return {
    campaign: {
      id: id(1),
      workspaceId: id(2),
      name: "Serum launch",
      audience: "Skincare fans",
      objective: "launch",
      objectiveDetails: null,
      desiredAction: "buy",
      targetUrl: "https://example.test/serum",
      keyMessage: null,
      channels: ["instagram", "facebook"],
      languages: ["en"],
      contentType: "promotional",
      tone: "warm",
      excludedFactIds: [],
      excludedAttributes: [],
    },
    facts: [],
    excluded: [],
    chunks: [],
    style: null,
    voiceNotes: "",
    assets: [{ id: id(10), description: "The serum bottle", role: "product", focus: { x: 0.5, y: 0.4 }, colors: [] }],
    backgrounds: [{ id: id(11), description: "Soft texture", role: "texture", focus: null, colors: [] }],
    missing: [],
    supplied: [],
    limits: CHANNEL_LIMITS,
    ...extra,
  };
}

const POST: PostDraft = {
  channel: "instagram",
  language: "en",
  format: "single",
  headline: "Brighter skin in four weeks",
  caption: "Our new vitamin C serum brightens skin in four weeks.",
  cta: "Shop now",
  link: null,
  hashtags: [],
  claims: [],
  templateKey: "announcement",
  assetId: id(10),
  imageText: { headline: "Brighter skin", subline: "Vitamin C serum, now in stores", cta: "Shop now", badge: null },
};

const brief = (extra: Partial<DesignBrief> = {}): DesignBrief => ({
  post: POST,
  index: 0,
  context: context(),
  look: LOOK,
  hasLogo: true,
  hasOffer: false,
  avoid: [],
  ...extra,
});

const LAYOUT: LayoutAnswer = {
  photo: { placement: "left", shape: "arch", scale: 0.55, tilt: 0 },
  background: "solid",
  text: { anchor: "middle-right", align: "left", panel: "none", headline: "quiet", scale: "airy" },
  motif: { kind: "arc", place: "bottom-left", intensity: 0.4 },
  badge: "stamp",
  cta: "underline",
  seed: 42,
};

/** What a free composition is sanitised against in the tests: an offered photo, no offer. */
const GIVEN = { photo: true, illustration: false, background: false, hasOffer: false, headlineLength: 0 };

describe("the offline art director", () => {
  it("answers in the schema with a layout that can be built, for many posts", () => {
    for (const assets of [context().assets, []]) {
      for (let index = 0; index < 40; index++) {
        const b = brief({ index, context: context({ assets }) });
        const answer = mockDesign(b);
        expect(ArtAnswer.safeParse(answer).success).toBe(true);
        const choice = sanitizeDesign(answer, b);
        expect(ArtDirection.safeParse(choice.art).success).toBe(true);
        expect(Composition.safeParse(choice.layout).success).toBe(true);
      }
    }
  });

  it("gives the posts of a campaign varied ad layouts", () => {
    for (let n = 0; n < 50; n++) {
      for (const tone of ["playful", "warm", "professional", "bold", null] as const) {
        for (const assets of [context().assets, []]) {
          const ctx = context({ assets, campaign: { ...context().campaign, id: id(1000 + n), tone } });
          const layouts = Array.from({ length: 12 }, (_, index) => sanitizeDesign(mockDesign(brief({ index, context: ctx })), brief({ index, context: ctx })).layout);
          // An ad layout or a free composition, never the retired small card on a plain page.
          for (const layout of layouts) expect(layout.preset !== undefined || !retiredComposition(layout)).toBe(true);
          // Keys are the arrangement drawn (two presets drawing one picture count once).
          expect(new Set(layouts.map(compositionKey)).size).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it("gives different campaigns different layouts for their first post", () => {
    const first = new Set(
      Array.from({ length: 8 }, (_, n) => {
        const b = brief({ context: context({ campaign: { ...context().campaign, id: id(100 + n) } }) });
        return compositionKey(sanitizeDesign(mockDesign(b), b).layout);
      }),
    );
    expect(first.size).toBeGreaterThanOrEqual(3);
  });

  it("answers the same for the same post", () => {
    expect(mockDesign(brief({ index: 3 }))).toEqual(mockDesign(brief({ index: 3 })));
  });

  it("composes layouts the sanitiser leaves as they are", () => {
    for (let index = 0; index < 20; index++) {
      for (const hasOffer of [true, false]) {
        const b = brief({ index, hasOffer });
        const answer = mockDesign(b);
        expect(sanitizeDesign(answer, b).layout).toEqual(Composition.parse(answer.layout));
      }
    }
  });

  it("shows an offered photo, else asks for an illustration or sets the words alone", () => {
    for (let index = 0; index < 8; index++) {
      const choice = sanitizeDesign(mockDesign(brief({ index })), brief({ index }));
      if (choice.layout.photo.placement !== "none") expect(choice.photo).toBe(id(10));
      expect(choice.illustration).toBeNull();
    }
    const bare = context({ assets: [] });
    const choices = Array.from({ length: 8 }, (_, index) => sanitizeDesign(mockDesign(brief({ index, context: bare })), brief({ index, context: bare })));
    expect(choices.some((choice) => choice.layout.photo.placement === "none")).toBe(true);
    expect(choices.some((choice) => choice.illustration !== null)).toBe(true);
    for (const choice of choices) {
      expect(choice.photo).toBeNull();
      expect(choice.illustration !== null).toBe(choice.layout.photo.placement !== "none");
    }
  });

  it("passes over layouts already taken", () => {
    const own = compositionKey(sanitizeDesign(mockDesign(brief()), brief()).layout);
    const next = sanitizeDesign(mockDesign(brief({ avoidKeys: [own] })), brief({ avoidKeys: [own] }));
    expect(compositionKey(next.layout)).not.toBe(own);
  });

  it("keeps casual layouts out of a professional campaign", () => {
    const formal = context({ campaign: { ...context().campaign, tone: "professional" } });
    for (let index = 0; index < 24; index++) {
      const layout = mockDesign(brief({ index, context: formal })).layout;
      expect(["polaroid", "ticket"]).not.toContain(layout.photo.placement === "none" ? "" : layout.photo.shape);
      expect(layout.text.headline).not.toBe("marker");
    }
  });
});

describe("what the art director is told", () => {
  it("explains every building block of a layout", () => {
    const lists: readonly (readonly string[])[] = [
      PHOTO_PLACEMENTS,
      PHOTO_SHAPES,
      BACKGROUND_STYLES,
      TEXT_PANELS,
      HEADLINE_STYLES,
      TEXT_SCALES,
      MOTIFS,
      MOTIF_PLACES,
      BADGE_STYLES,
      CTA_STYLES,
    ];
    // Each value comes with a note on what it is good for.
    for (const list of lists) for (const value of list) expect(ART_DIRECTOR_INSTRUCTIONS).toContain(`${value} (`);
    for (const value of TEXT_ANCHORS) expect(ART_DIRECTOR_INSTRUCTIONS).toContain(value);
    expect(ART_DIRECTOR_INSTRUCTIONS).toMatch(/stock template/);
  });

  it("lists the designs to differ from and gives each post its own starting point", () => {
    const prompt = designPrompt(brief({ avoid: ["photo left in a arch frame; solid background"] }));
    expect(prompt).toContain("photo left in a arch frame; solid background");
    expect(prompt).toMatch(/For variety across the campaign, lean towards (the photo \w+|a typographic layout)/);
    // Only the photo's place is suggested: the rest of the layout is the model's own.
    expect(prompt).not.toMatch(/lean towards[^.]*(frame|headline)/);
    const steer = (index: number) => /lean towards ([^.(]+)/.exec(designPrompt(brief({ index })))![1];
    expect(new Set([0, 1, 2, 3].map(steer)).size).toBeGreaterThan(1);
    expect(designPrompt(brief({ index: 2 }))).toContain("The posts beside it lean towards");
  });

  it("nudges the layout by the post's content type, outside the data blocks", () => {
    const outside = (prompt: string) => prompt.replace(/<<<[\s\S]*?>>>/g, "");
    // The campaign's type, with its offer only when the post has one.
    expect(outside(designPrompt(brief({ hasOffer: true })))).toMatch(/This is a promotional post.*Give the offer its badge/);
    expect(outside(designPrompt(brief()))).not.toMatch(/Give the offer its badge/);
    // With no type asked for, the one the writer chose for the post; a made-up label is ignored.
    const free = context();
    free.campaign = { ...free.campaign, contentType: null };
    const chosen = { ...POST, concept: { angle: "a", hook: "b", visual: "c", type: "interactive" as const, shape: "a this-or-that choice" } };
    expect(outside(designPrompt(brief({ context: free, post: chosen })))).toMatch(/This is an interactive post[^\n]*words first/);
    const madeUp = { ...POST, concept: { angle: "a", hook: "b", visual: "c", type: "clickbait" } } as unknown as PostDraft;
    expect(designPrompt(brief({ context: free, post: madeUp }))).not.toMatch(/This is an? /);
    expect(ART_DIRECTOR_INSTRUCTIONS).toMatch(/nudges, not rules/);
  });

  it("describes the layout being replaced in a redesign", () => {
    const layout = Composition.parse(LAYOUT);
    const prompt = designPrompt(
      brief({ redesign: { notes: ["Move the words off the photo."], previous: { template: "split", art: ArtDirection.parse({}), photo: id(10), layout } } }),
    );
    expect(prompt).toContain(describeComposition(layout));
    expect(prompt).toContain("Move the words off the photo.");
    expect(prompt).not.toContain("lean towards");
  });
});

describe("the design a model answers is made safe", () => {
  const answer = (extra: Partial<ArtAnswer> = {}, layout: Partial<LayoutAnswer> = {}): ArtAnswer => ({
    rationale: "Calm and premium.",
    layout: { ...LAYOUT, ...layout },
    template: "split",
    photo: id(10),
    illustration: null,
    background: null,
    mode: "dark",
    accent: "accent",
    fonts: "editorial",
    photoTreatment: "warm",
    logo: "top-left",
    ...extra,
  });

  it("keeps a carousel a carousel, with its layout", () => {
    const choice = sanitizeDesign(answer(), brief({ post: { ...POST, format: "carousel" } }));
    expect(choice.template).toBe("carousel");
    expect(choice.layout.photo.placement).toBe("left");
  });

  it("never uses a photo or background that was not offered", () => {
    const choice = sanitizeDesign(answer({ photo: id(99), background: id(98) }, { background: "generated" }), brief());
    expect(choice.photo).toBeNull();
    expect(choice.art.background).toBeNull();
    expect(choice.layout.background).not.toBe("generated");
  });

  it("turns a photo place with nothing to show into a typographic layout", () => {
    const choice = sanitizeDesign(answer({ photo: null }), brief());
    expect(choice.layout.photo.placement).toBe("none");
    expect(choice.illustration).toBeNull();
  });

  it("asks for an illustration only when the layout shows a picture and no offered photo fills it", () => {
    const drawn = sanitizeDesign(answer({ photo: null, illustration: "  A sunlit shelf of  glass jars " }), brief());
    expect(drawn.layout.photo.placement).toBe("left");
    expect(drawn.illustration).toBe("A sunlit shelf of glass jars");
    expect(sanitizeDesign(answer({ illustration: "Jars" }), brief()).illustration).toBeNull();
    const typographic = sanitizeDesign(answer({ illustration: "Jars" }, { photo: { ...LAYOUT.photo, placement: "none" } }), brief());
    expect(typographic.illustration).toBeNull();
    expect(typographic.photo).toBeNull();
  });

  it("keeps generated backgrounds off the ad layouts, whose pages are the brand's colour", () => {
    expect(sanitizeDesign(answer({ background: id(11) }, { background: "generated", preset: "split" }), brief()).art.background).toBeNull();
    expect(sanitizeDesign(answer({ background: id(11) }, { background: "duo" }), brief()).art.background).toBeNull();
    // A free composition (of a lifestyle photo) keeps its generated page.
    expect(sanitizeDesign(answer({ background: id(11) }, { background: "generated" }), brief({ context: context({ assets: [{ ...context().assets[0]!, role: "lifestyle" }] }) })).art.background).toBe(id(11));
  });

  it("keeps a free composition as composed, and retires only the small card on a plain page", () => {
    const free = sanitizeDesign(answer({}, { photo: { placement: "right", shape: "arch", scale: 0.8, tilt: 4 }, preset: null }), brief({ context: context({ assets: [{ ...context().assets[0]!, role: "lifestyle" }] }) }));
    expect(free.layout.preset).toBeUndefined();
    expect(free.layout.photo.shape).toBe("arch");
    const card = sanitizeDesign(answer({}, { photo: { placement: "inset", shape: "rounded", scale: 0.5, tilt: 0 }, background: "solid", preset: null }), brief({ context: context({ assets: [{ ...context().assets[0]!, role: "lifestyle" }] }) }));
    expect(card.layout.preset).toBeDefined();
    // A product shot composed freely in a frame that would crop it goes to a preset that shows it whole.
    const product = context({ assets: [{ ...context().assets[0]!, role: "product" }] });
    const productBrief = brief({ context: product });
    const framed = sanitizeDesign(answer({ photo: product.assets[0]!.id }, { photo: { placement: "right", shape: "arch", scale: 0.8, tilt: 0 }, preset: null }), productBrief);
    expect(framed.layout.preset).toBeDefined();
    expect(["hero", "caption"]).not.toContain(framed.layout.preset);
    // A named preset the post can carry is used as named.
    expect(sanitizeDesign(answer({}, { preset: "luxe" }), brief()).layout.preset).toBe("luxe");
  });

  it("gives an offer template only to a post with an offer, and a photo template only with a photo", () => {
    expect(sanitizeDesign(answer({ template: "offer-badge" }), brief()).template).not.toMatch(/^offer-/);
    expect(sanitizeDesign(answer({ template: "photo-overlay", photo: null }), brief()).template).not.toBe("photo-overlay");
    // With an ad layout the fallback template is the layout's closest; a poster's is the offer poster.
    expect(sanitizeDesign(answer({ template: "offer-badge" }, { preset: "poster" }), brief({ hasOffer: true })).template).toBe("offer-poster");
    expect(sanitizeDesign(answer({ template: "offer-badge" }, { preset: "poster" }), brief()).template).not.toMatch(/^offer-/);
  });

  it("keeps a badge style only for a post with an offer", () => {
    expect(sanitizeLayout(LAYOUT, { ...GIVEN, hasOffer: true }).badge).toBe("stamp");
    expect(sanitizeLayout(LAYOUT, GIVEN).badge).toBe(NO_BADGE);
    // An ad layout sets the offer in its words: the poster's huge number only when there is one.
    expect(sanitizeDesign(answer({}, { preset: "poster" }), brief({ hasOffer: true })).layout.badge).toBe("number");
    expect(sanitizeDesign(answer({}, { preset: "split" }), brief()).layout.badge).toBe(NO_BADGE);
  });

  it("clamps the layout's numbers and tilts only a photo that floats", () => {
    const wild = { photo: { placement: "inset" as const, shape: "polaroid" as const, scale: 5, tilt: 99 }, motif: { ...LAYOUT.motif, intensity: -3 }, seed: 123456 };
    const free = (layout: Partial<LayoutAnswer>) => sanitizeLayout({ ...LAYOUT, ...layout }, GIVEN);
    expect(free(wild).photo).toMatchObject({ scale: 1, tilt: 10 });
    expect(free(wild).motif.intensity).toBe(0.1);
    expect(free(wild).seed).toBe(9999);
    const choice = sanitizeDesign(answer({}, wild), brief({ context: context({ assets: [{ ...context().assets[0]!, role: "lifestyle" }] }) }));
    expect(choice.layout.seed).toBe(9999);
    expect(choice.art.seed).toBe(9999);
    // A rect or slant runs to the edge beside the words, so it is never tilted; an arch there floats inside the margins.
    expect(free({ photo: { ...LAYOUT.photo, shape: "rect", tilt: 8, scale: 0 } }).photo).toMatchObject({ tilt: 0, scale: 0.3 });
    expect(free({ photo: { ...LAYOUT.photo, tilt: 8 } }).photo.tilt).toBe(8);
    expect(free({ photo: { placement: "inset", shape: "rect", scale: 0.6, tilt: -4 } }).photo.tilt).toBe(-4);
    // A full placement keeps its frame: a circle makes one large framed photo.
    expect(free({ photo: { placement: "full", shape: "circle", scale: 0.8, tilt: 0 } }).photo.shape).toBe("circle");
    // A free polaroid keeps its (clamped) tilt; an ad layout is never tilted, never a floating frame.
    expect(choice.layout.photo).toMatchObject({ shape: "polaroid", tilt: 10 });
    const preset = sanitizeDesign(answer({}, { ...wild, preset: "split" }), brief());
    expect(preset.layout.photo.tilt).toBe(0);
    expect(["rect", "cutout"]).toContain(preset.layout.photo.shape);
  });

  it("sets a long headline in a style that carries it, and never sets words on the left flush right", () => {
    const length = (post: PostDraft) => Array.from(post.imageText?.headline || post.headline).length;
    const free = (layout: Partial<LayoutAnswer>, post: PostDraft = POST) => sanitizeLayout({ ...LAYOUT, ...layout }, { ...GIVEN, headlineLength: length(post) });
    const long = { ...POST, imageText: { ...POST.imageText!, headline: "Brighter, smoother skin in only four weeks" } };
    const huge = { text: { ...LAYOUT.text, headline: "huge" as const } };
    expect(free(huge, long).text.headline).toBe("bold");
    expect(free(huge).text.headline).toBe("huge");
    expect(free({ text: { ...LAYOUT.text, headline: "outlined" } }, long).text.headline).toBe("caps");
    // Outlined letters only for a word or two: "Brighter skin" (13 characters) keeps them, a 17-character headline does not.
    const outlined = { text: { ...LAYOUT.text, headline: "outlined" as const } };
    expect(free(outlined).text.headline).toBe("outlined");
    const medium = { ...POST, imageText: { ...POST.imageText!, headline: "Brighter skin now" } };
    expect(free(outlined, medium).text.headline).toBe("caps");
    expect(free({ text: { ...LAYOUT.text, anchor: "bottom-left", align: "right" } }).text.align).toBe("left");
    // The statement layout keeps huge type to a short headline too.
    expect(sanitizeDesign(answer({ photo: null }, { preset: "statement" }), brief({ post: long })).layout.text.headline).toBe("bold");
  });

  it("never mirrors the built layout, and keeps its motif when the art is applied", () => {
    const choice = sanitizeDesign(answer({}, { motif: { kind: "dots", place: "edges", intensity: 0.5 } }), brief({ context: context({ assets: [{ ...context().assets[0]!, role: "lifestyle" }] }) }));
    expect(choice.art.mirror).toBe(false);
    expect(choice.art.extras).toEqual([]);
    // A free composition keeps its motif; an ad layout carries none.
    expect(choice.layout.motif.kind).toBe("dots");
    expect(sanitizeDesign(answer({}, { motif: { kind: "dots", place: "edges", intensity: 0.5 }, preset: "split" }), brief()).layout.motif.kind).toBe("none");
  });

  it("cuts a long idea or illustration rather than refusing the design", () => {
    const wordy = answer({ rationale: "An idea. ".repeat(90).trim(), photo: null, illustration: "A shelf of jars ".repeat(30).trim() });
    expect(ArtAnswer.safeParse(wordy).success).toBe(true);
    const choice = sanitizeDesign(wordy, brief());
    expect(choice.rationale.length).toBeLessThanOrEqual(400);
    expect(choice.illustration!.length).toBeLessThanOrEqual(300);
  });

  it("keeps the logo where the layout puts it when there is no logo", () => {
    expect(sanitizeDesign(answer({ logo: "top-left" }), brief({ hasLogo: false })).art.logo).toBe("auto");
  });
});

describe("the offline reviewer", () => {
  const input = (extra: Partial<ReviewInput> = {}): ReviewInput => ({
    post: POST,
    context: context(),
    look: LOOK,
    design: "template split",
    found: [],
    others: [],
    images: [],
    ...extra,
  });

  it("passes a clean post and writes alt text", () => {
    const verdict = mockReview(input());
    expect(ReviewVerdict.safeParse(verdict).success).toBe(true);
    expect(passes(verdict, 7)).toBe(true);
    expect(verdict.altText).toContain("Brighter skin");
  });

  it("fails a post the checks found problems in, as major problems to fix", () => {
    const verdict = mockReview(input({ found: [{ area: "facts", problem: 'It states "$45"', fix: "rewrite_copy" }] }));
    expect(passes(verdict, 7)).toBe(false);
    expect(verdict.issues[0]).toMatchObject({ severity: "major", fix: "rewrite_copy" });
  });

  it("sends back a caption that opens with a bare greeting", () => {
    const verdict = mockReview(input({ post: { ...POST, caption: "Hey friends!\nOur serum is here." } }));
    expect(verdict.issues.some((issue) => issue.area === "copy" && issue.severity === "major")).toBe(true);
  });

  it("asks for a shorter button label", () => {
    const verdict = mockReview(input({ post: { ...POST, imageText: { ...POST.imageText!, cta: "Learn more with a quote" } } }));
    expect(verdict.issues.some((issue) => issue.area === "cta")).toBe(true);
  });

  it("sends back a layout that repeats another post's", () => {
    const layout = Composition.parse(LAYOUT);
    const repeat = mockReview(input({ layout, otherLayouts: [layout] }));
    expect(repeat.issues).toContainEqual(expect.objectContaining({ area: "variety", severity: "major", fix: "redesign" }));
    const other = Composition.parse({ ...LAYOUT, photo: { ...LAYOUT.photo, placement: "top" } });
    expect(mockReview(input({ layout, otherLayouts: [other] })).issues).toEqual([]);
  });

  it("does not pass a score under the mark, even with no major problem", () => {
    expect(passes({ score: 6, issues: [], altText: "", summary: "" }, 7)).toBe(false);
    expect(passes({ score: 9, issues: [{ area: "logo", severity: "major", problem: "x", fix: "redesign", instruction: "" }], altText: "", summary: "" }, 7)).toBe(false);
  });
});

describe("what the reviewer is told", () => {
  const input = (extra: Partial<ReviewInput> = {}): ReviewInput => ({
    post: POST,
    context: context(),
    look: LOOK,
    design: "template split",
    found: [],
    others: [],
    images: [],
    ...extra,
  });

  it("says there is a logo only when the brand has one", () => {
    expect(reviewPrompt(input({ hasLogo: true }))).toContain("logo: yes");
    for (const hasLogo of [false, undefined]) {
      const prompt = reviewPrompt(input({ hasLogo }));
      expect(prompt).toContain("logo: none");
      expect(prompt).toContain("Do not report a missing logo");
    }
  });

  it("is shown the layout and the other posts' layouts, and judges originality", () => {
    const layout = Composition.parse(LAYOUT);
    const other = Composition.parse({ ...LAYOUT, photo: { ...LAYOUT.photo, placement: "top" } });
    const prompt = reviewPrompt(input({ layout, otherLayouts: [other] }));
    expect(prompt).toContain(`layout: ${describeComposition(layout)}`);
    expect(prompt).toContain(describeComposition(other));
    // Not repeated when the caller already described it.
    const described = reviewPrompt(input({ design: `template split; ${describeComposition(layout)}`, layout }));
    expect(described.split(describeComposition(layout)).length).toBe(2);
    expect(REVIEW_INSTRUCTIONS).toMatch(/generic template/);
    expect(REVIEW_INSTRUCTIONS).toMatch(/- variety: .*redesign/);
  });

  it("treats a detail awaiting confirmation as intended", () => {
    expect(REVIEW_INSTRUCTIONS).toContain("{{confirm:promo_end_date}}");
    expect(REVIEW_INSTRUCTIONS).toMatch(/Do not add any other problem about the token, its label or the detail it stands for/);
  });

  it("points out words for the graphic that run past their length", () => {
    const long = reviewPrompt(input({ post: { ...POST, imageText: { ...POST.imageText!, cta: "Book your free consultation" } } }));
    expect(long).toContain("button: 27 of 24 characters");
    expect(reviewPrompt(input())).not.toContain("run past the length");
  });
});

describe("details the owner leaves out", () => {
  const fact = { id: id(5), sourceId: id(6), page: null, subject: "Serum", attribute: "price" as const, valueText: "$34.99 for 30 ml", valueNumber: 34.99, currency: "USD", valueDate: null };

  it("are found in the copy by value, however they are written", () => {
    const found = excludedMentions([{ field: "caption", text: "Now just $34.99. Shop today." }], [fact], "en");
    expect(found).toEqual(["$34.99"]);
  });

  it("are found in the words on the graphic too", () => {
    expect(excludedMentions([{ field: "graphic", text: "Only $34.99" }], [fact], "en")).toHaveLength(1);
  });

  it("leave other numbers alone", () => {
    expect(excludedMentions([{ field: "caption", text: "Brighter skin in 4 weeks." }], [fact], "en")).toEqual([]);
  });

  it("are no longer required details", () => {
    expect(missingFields("promotion", "learn_more", [], "https://example.test")).toContain("price");
    expect(missingFields("promotion", "learn_more", [], "https://example.test", ["price", "discount"])).not.toContain("price");
    // Leaving out prices waives the price detail: the owner chose not to state it, so nothing waits for a person.
    expect(missingFields("promotion", "learn_more", [], "https://example.test", ["price"])).not.toContain("price");
  });
});

describe("the offline brand reader, backgrounds and suggestions", () => {
  it("reads a palette by role, from named colours when there are enough", () => {
    const reading = mockBrandReading({
      workspaceId: id(2),
      images: [],
      styleProfile: null,
      voiceNotes: "",
      excerpts: [],
      namedColors: ["#8e2c48", "#1d6f8c", "#fff8f9", "#2b1420"],
      seed: id(2),
    });
    expect(BrandReading.safeParse(reading).success).toBe(true);
    expect(reading.palette.primary).toBe("#8e2c48");
  });

  it("asks for an illustration in the brand's palette with no words, logos, packaging or people", () => {
    const prompt = illustrationPrompt("A glowing bottle\n on a sunlit shelf", LOOK.colors, ["warm", "calm"]);
    expect(prompt).toContain("A glowing bottle on a sunlit shelf");
    expect(prompt).toContain(LOOK.colors.primary);
    expect(prompt).toContain("Mood: warm, calm.");
    expect(prompt).toMatch(/Strictly no text, letters.*logos, brand names, product packaging.*no recognisable people/);
  });

  it("draws an offline illustration of its own for each idea", () => {
    const one = mockIllustration("A sunlit shelf", LOOK.colors, 64);
    expect(Array.from(one.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(mockIllustration("A sunlit shelf", LOOK.colors, 64)).toEqual(one);
    expect(mockIllustration("Waves at dawn", LOOK.colors, 64)).not.toEqual(one);
  });

  it("makes one illustration offline, logged like any image task", async () => {
    const rows: Record<string, unknown>[] = [];
    const db = { from: () => ({ insert: async (row: Record<string, unknown>) => (rows.push(row), { error: null }) }) } as unknown as ServiceClient;
    const result = await makeIllustration({ workspaceId: id(2), prompt: "A sunlit shelf", colors: LOOK.colors, mood: [] }, { db, mockMode: true });
    expect(result.images).toHaveLength(1);
    expect(result.mediaType).toBe("image/png");
    expect(rows[0]).toMatchObject({ task: "generate_illustration", status: "ok" });
  });

  it("makes valid PNG backgrounds", () => {
    const [image] = mockBackgrounds(LOOK.colors, 1);
    expect(Array.from(image!.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("suggests the key facts, prices first, and a promotion when there is an offer", () => {
    const suggestion = mockSuggestion({
      workspaceId: id(2),
      titles: ["serum-launch.pdf"],
      facts: [
        { id: id(20), subject: "Serum", attribute: "feature", valueText: "15% vitamin C" },
        { id: id(21), subject: "Serum", attribute: "price", valueText: "$34.99" },
      ],
      excerpts: [],
    });
    expect(CampaignSuggestionAnswer.safeParse(suggestion).success).toBe(true);
    expect(suggestion.keyFacts[0]).toBe(id(21));
    expect(suggestion.objective).toBe("promotion");
    expect(suggestion.name).toBe("serum launch");
  });
});
