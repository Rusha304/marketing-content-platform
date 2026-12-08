import { describe, expect, it } from "vitest";
import { draftPrompt, rewritePrompt, transcreatePrompt } from "@/lib/ai/campaign-prompts";
import { CONTENT_TYPE_GUIDANCE, contentTypeGuidance, contentTypeHook, TONE_GUIDANCE } from "@/lib/ai/content-types";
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

  it("is left out when the campaign asks for no type or tone", () => {
    expect(contentTypeGuidance(null, null)).toBeNull();
    expect(draftPrompt(context(null), "en")).not.toContain("Content type requested");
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
      const hook = contentTypeHook(type, language, "Spring Sale", false)!;
      expect(draft.posts.find((post) => post.channel === "linkedin")!.caption).toContain(hook);
    },
  );

  it("states no number, price or date in any hook", () => {
    for (const type of CONTENT_TYPES) {
      for (const language of ["en", "ko", "es", "ja", "zh-Hans", "hi"]) {
        for (const formal of [false, true]) {
          expect(extractClaims(contentTypeHook(type, language, "Spring Sale", formal)!)).toEqual([]);
        }
      }
    }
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
      expect(contentTypeHook("social_proof", "en", "Spring Sale", formal)).not.toMatch(/customers value|keep coming back|love/i);
      expect(contentTypeHook("social_proof", "ko", "봄 세일", formal)).not.toMatch(/반기|다시 찾/);
      expect(contentTypeHook("announcement", "en", "Spring Sale", formal)).not.toMatch(/is here|now open|available/i);
    }
  });
});
