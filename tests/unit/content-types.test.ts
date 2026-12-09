import { describe, expect, it } from "vitest";
import { DRAFT_CAMPAIGN_INSTRUCTIONS, draftPrompt, polishPrompt, rewritePrompt, transcreatePrompt } from "@/lib/ai/campaign-prompts";
import {
  CAMPAIGN_VARIETY,
  CONTENT_TYPE_GUIDANCE,
  CONTENT_TYPE_RECIPES,
  contentTypeDesignNudge,
  contentTypeGuidance,
  contentTypeHook,
  contentTypeHooks,
  MOCK_SHAPES,
  TONE_GUIDANCE,
  WRITER_CHOOSES,
} from "@/lib/ai/content-types";
import { mockDraftCampaign, type ChannelLimits, type DraftInput } from "@/lib/ai/mock-campaign";
import { CampaignDraft, onePostPerChannel, type PostDraft } from "@/lib/ai/schemas";
import { CONTENT_TYPES, type ContentType } from "@/lib/analytics/taxonomy";
import type { GenerationContext } from "@/lib/campaigns/context";
import { CHANNELS, type Channel } from "@/lib/campaigns/model";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import { extractClaims } from "@/lib/facts/verify";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function context(contentType: ContentType | null, tone: GenerationContext["campaign"]["tone"] = null): GenerationContext {
  return {
    campaign: {
      id: id(1),
      workspaceId: id(2),
      name: "Autumn classes",
      audience: "Busy parents",
      objective: "promotion",
      objectiveDetails: null,
      desiredAction: "book",
      targetUrl: "https://example.test/book",
      keyMessage: null,
      channels: ["instagram"],
      languages: ["en"],
      contentType,
      tone,
      excludedFactIds: [],
      excludedAttributes: [],
    },
    facts: [],
    excluded: [],
    chunks: [],
    style: null,
    voiceNotes: "",
    assets: [],
    backgrounds: [],
    missing: [],
    supplied: [],
    limits: CHANNEL_LIMITS,
  };
}

const POST: PostDraft = {
  channel: "instagram",
  language: "en",
  format: "single",
  headline: "Autumn classes",
  caption: "Join us this autumn.",
  cta: "Book now",
  link: null,
  hashtags: [],
  claims: [],
  templateKey: "announcement",
  assetId: null,
};

describe("content-type guidance in prompts", () => {
  it.each(CONTENT_TYPES)("is in the draft, transcreate and rewrite prompts for %s", (type) => {
    const ctx = context(type, "warm");
    const brief: CampaignDraft["brief"] = { audience: "a", objective: "b", mainMessage: "c", callToAction: "d", sourcesUsed: [] };
    for (const prompt of [draftPrompt(ctx, "en"), transcreatePrompt(ctx, brief, "ko"), rewritePrompt(ctx, POST, "Shorter")]) {
      expect(prompt).toContain(CONTENT_TYPE_GUIDANCE[type]);
      expect(prompt).toContain(TONE_GUIDANCE.warm);
    }
  });

  it.each(CONTENT_TYPES)("gives the draft prompt the whole %s recipe, as a range to vary", (type) => {
    const prompt = draftPrompt(context(type), "en");
    const recipe = CONTENT_TYPE_RECIPES[type];
    expect(prompt).toContain(recipe.purpose);
    for (const shape of recipe.shapes) expect(prompt).toContain(shape);
    for (const part of [recipe.opening, recipe.tone, recipe.cta, recipe.graphic, recipe.fallback]) expect(prompt).toContain(part);
    // Versatile, not a template: a shape per post, fitted to the channel, labelled in the concept.
    expect(prompt).toContain(CAMPAIGN_VARIETY);
    expect(prompt).toMatch(/no two posts of the campaign open or run the same way/);
    expect(prompt).toMatch(/LinkedIn/);
    // Only this type's recipe is given.
    for (const other of CONTENT_TYPES.filter((item) => item !== type)) {
      expect(prompt).not.toContain(CONTENT_TYPE_GUIDANCE[other]);
    }
  });

  it("no longer tells every post to open with the offer whatever its type", () => {
    expect(DRAFT_CAMPAIGN_INSTRUCTIONS).not.toMatch(/Open with what matters most to the audience: the product and its offer/);
    expect(DRAFT_CAMPAIGN_INSTRUCTIONS).toMatch(/the way the post's content type opens/);
    expect(DRAFT_CAMPAIGN_INSTRUCTIONS).toMatch(/its content type and the shape it takes/);
  });

  it("asks a rewrite or polish to keep the post's type and shape rather than vary it", () => {
    const prompt = rewritePrompt(context("interactive"), POST, "Shorter");
    expect(prompt).toContain(CONTENT_TYPE_GUIDANCE.interactive);
    expect(prompt).toMatch(/Keep the post's type and the shape its concept names/);
    expect(prompt).not.toContain(CAMPAIGN_VARIETY);
    expect(polishPrompt(context(null), POST, ["Too long"])).toMatch(/Keep the post's content type and shape/);
  });

  it("lets the writer choose a type for each post, and label it, when the campaign asks for none", () => {
    const prompt = draftPrompt(context(null), "en");
    expect(prompt).not.toContain("Content type requested");
    expect(prompt).toContain(WRITER_CHOOSES);
    for (const type of CONTENT_TYPES) expect(prompt).toContain(`- ${type}: ${CONTENT_TYPE_RECIPES[type].purpose}`);
    expect(prompt).toMatch(/give type \(the type you chose\) and shape/);
    for (const tone of Object.values(TONE_GUIDANCE)) expect(contentTypeGuidance(null, null)).not.toContain(tone);
  });

  it("is never inside an untrusted data block", () => {
    const prompt = draftPrompt(context("entertaining"), "en");
    const blocks = [...prompt.matchAll(/<<<[\s\S]*?>>>/g)].map((match) => match[0]).join("\n");
    expect(blocks).not.toContain(CONTENT_TYPE_GUIDANCE.entertaining);
  });

  it("says humour never changes a fact", () => {
    expect(CONTENT_TYPE_GUIDANCE.entertaining).toMatch(/never changes, exaggerates or invents a fact/);
  });
});

const LIMITS: Record<Channel, ChannelLimits> = {
  bluesky: { maxLength: 300, graphemes: true, maxHashtags: 3, carousel: null },
  linkedin: { maxLength: 3000, graphemes: false, maxHashtags: 5, carousel: null },
  instagram: { maxLength: 2200, graphemes: false, maxHashtags: 30, carousel: { min: 2, max: 10 } },
  facebook: { maxLength: 63206, graphemes: false, maxHashtags: 10, carousel: { min: 2, max: 10 } },
};

function input(language: string, contentType: ContentType | null): DraftInput {
  return {
    campaign: {
      name: "Spring Sale",
      audience: "Local families",
      objective: "promotion",
      objectiveDetails: null,
      desiredAction: "book",
      targetUrl: "https://example.test/book",
      keyMessage: null,
      channels: [...CHANNELS],
      contentType,
    },
    language,
    facts: [],
    missing: [],
    assets: [],
    sourceIds: [],
    limits: LIMITS,
  };
}

describe("the offline writer's opening per content type", () => {
  it.each(CONTENT_TYPES.flatMap((type) => ["en", "ko", "es", "ja", "zh-Hans", "hi"].map((language) => [type, language] as const)))(
    "opens a %s post in %s with the type's hook and stays valid",
    (type, language) => {
      const draft = mockDraftCampaign(input(language, type));
      onePostPerChannel(CampaignDraft, [...CHANNELS]).parse(draft);
      // LinkedIn is the campaign's second channel, so it takes the type's second shape where the language has one
      // (an announcement's "save the date" only with a date to save: these posts have none).
      const hook = contentTypeHook(type, language, "Spring Sale", false, 1, false)!;
      const linkedin = draft.posts.find((post) => post.channel === "linkedin")!;
      expect(linkedin.caption).toContain(hook);
      expect(linkedin.concept).toMatchObject({ type });
      expect(linkedin.concept!.shape).toBeTruthy();
    },
  );

  it("states no number, price or date in any hook", () => {
    for (const type of CONTENT_TYPES) {
      for (const language of ["en", "ko", "es", "ja", "zh-Hans", "hi"]) {
        for (const formal of [false, true]) {
          const hooks = contentTypeHooks(type, language, "Spring Sale", formal);
          expect(hooks.length).toBeGreaterThan(0);
          for (const hook of hooks) expect(extractClaims(hook), hook).toEqual([]);
        }
      }
    }
  });

  it("has a shape name for every English and Korean opening", () => {
    for (const type of CONTENT_TYPES) {
      for (const language of ["en", "ko"]) {
        expect(contentTypeHooks(type, language, "Spring Sale", false)).toHaveLength(MOCK_SHAPES[type].length);
      }
    }
  });

  it("opens each post of an English campaign in its own shape", () => {
    for (const type of CONTENT_TYPES) {
      const posts = mockDraftCampaign(input("en", type)).posts;
      const shapes = posts.map((post) => post.concept?.shape);
      // Four channels, three shapes: the first three differ, the fourth comes round again. With no
      // date to save, an announcement's "save the date" gives way to its first shape.
      expect(new Set(shapes.slice(0, 3)).size, type).toBe(type === "announcement" ? 2 : 3);
      const linkedin = posts.find((post) => post.channel === "linkedin")!;
      const instagram = posts.find((post) => post.channel === "instagram")!;
      expect(linkedin.caption.split("\n")[0], type).not.toBe(instagram.caption.split("\n")[0]);
    }
  });

  it("says save the date only when there is a date to save", () => {
    expect(contentTypeHook("announcement", "en", "Spring Sale", false, 1, true)).toBe("Save the date: Spring Sale.");
    expect(contentTypeHook("announcement", "en", "Spring Sale", false, 1, false)).toBe("Big news about Spring Sale.");
    // Other types keep their second shape either way.
    expect(contentTypeHook("interactive", "en", "Spring Sale", false, 1, false)).toBe(contentTypeHook("interactive", "en", "Spring Sale", false, 1, true));
  });

  it("writes visibly different posts for different types from the same material", () => {
    const facts: DraftInput["facts"] = [
      { id: id(20), subject: "Spring class", attribute: "promo_start_date", valueText: "April 3, 2027", valueNumber: null, currency: null, valueDate: "2027-04-03" },
      { id: id(21), subject: "Spring class", attribute: "price", valueText: "$40", valueNumber: 40, currency: "USD", valueDate: null },
      { id: id(22), subject: "Spring class", attribute: "feature", valueText: "Small groups with a coach", valueNumber: null, currency: null, valueDate: null },
    ];
    const linkedin = (type: ContentType) =>
      mockDraftCampaign({ ...input("en", type), facts }).posts.find((post) => post.channel === "linkedin")!;
    const types: ContentType[] = ["interactive", "announcement", "promotional", "informative", "social_proof"];
    const posts = types.map(linkedin);
    // Different openings...
    const openings = posts.map((post) => post.caption.split("\n")[0]);
    expect(new Set(openings).size).toBe(types.length);
    // ...an interactive post asks, an announcement leads its details and its graphic with the date...
    expect(openings[0]).toMatch(/\?/);
    const announcement = posts[1]!;
    const lines = announcement.caption.split("\n");
    expect(lines.findIndex((line) => line.includes("April 3, 2027"))).toBeLessThan(lines.findIndex((line) => line.includes("$40")));
    expect(announcement.imageText?.subline).toContain("April 3, 2027");
    // ...while a promotional post keeps its price on the graphic, and each concept names its own type.
    expect(posts[2]!.imageText?.subline).toContain("$40");
    expect(posts.map((post) => post.concept?.type)).toEqual(types);
  });

  it("keeps the usual opening for other languages and for no type", () => {
    expect(contentTypeHook("entertaining", "fr", "Soldes", false)).toBeNull();
    // The writer writes traditional-script Chinese in English, so there is no simplified Chinese opening for it.
    expect(contentTypeHook("entertaining", "zh-Hant", "Spring Sale", false)).toBeNull();
    expect(contentTypeHook("entertaining", "zh-TW", "Spring Sale", false)).toBeNull();
    expect(contentTypeHook(null, "en", "Spring Sale", false)).toBeNull();
    const plain = mockDraftCampaign(input("en", null));
    expect(plain.posts[0]!.caption).not.toContain("POV");
  });

  it.each(["zh-Hant", "zh-TW"])("writes no simplified Chinese opening into a %s post", (language) => {
    const simplified = contentTypeHook("promotional", "zh-Hans", "Spring Sale", false)!;
    for (const post of mockDraftCampaign(input(language, "promotional")).posts) {
      expect(post.caption).not.toContain(simplified);
    }
  });
});

describe("hooks that could overclaim", () => {
  it("never claim customer approval or that something is already available", () => {
    for (const formal of [false, true]) {
      for (const hook of contentTypeHooks("social_proof", "en", "Spring Sale", formal)) {
        expect(hook).not.toMatch(/customers value|keep coming back|love/i);
      }
      for (const hook of contentTypeHooks("social_proof", "ko", "봄 세일", formal)) expect(hook).not.toMatch(/반기|다시 찾/);
      for (const hook of contentTypeHooks("announcement", "en", "Spring Sale", formal)) {
        expect(hook).not.toMatch(/is here|now open|available/i);
      }
    }
  });
});

describe("the design nudge per content type", () => {
  it("points questions and quotes at words-first layouts, offers at their badge and news at its date", () => {
    expect(contentTypeDesignNudge("interactive", false)).toMatch(/words first/);
    expect(contentTypeDesignNudge("social_proof", false)).toMatch(/quotation marks/);
    expect(contentTypeDesignNudge("announcement", false)).toMatch(/date set large/);
    expect(contentTypeDesignNudge("promotional", true)).toMatch(/badge/);
    // An offer is only made the hero when the post has one to show.
    expect(contentTypeDesignNudge("promotional", false)).not.toMatch(/badge|offer as the hero/);
    for (const type of CONTENT_TYPES) expect(contentTypeDesignNudge(type, false)).toMatch(/nudge, not a rule/);
  });

  it("ignores a label that is not a content type", () => {
    expect(contentTypeDesignNudge("clickbait", true)).toBeNull();
    expect(contentTypeDesignNudge(undefined, true)).toBeNull();
  });
});
