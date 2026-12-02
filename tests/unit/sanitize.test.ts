import { describe, expect, it } from "vitest";
import { CampaignDraft, onePostPerChannel, type PostDraft } from "@/lib/ai/schemas";
import type { GenerationContext } from "@/lib/campaigns/context";
import { sanitizeBrief, sanitizePost } from "@/lib/campaigns/sanitize";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";

const FACT = "11111111-1111-4111-8111-111111111111";
const ASSET = "22222222-2222-4222-8222-222222222222";
const SOURCE = "33333333-3333-4333-8333-333333333333";
const STRANGER = "99999999-9999-4999-8999-999999999999";

const context = {
  facts: [{ id: FACT, sourceId: SOURCE }],
  assets: [{ id: ASSET, description: "banner" }],
  limits: CHANNEL_LIMITS,
} as unknown as GenerationContext;

const post = (extra: Partial<PostDraft> = {}): PostDraft => ({
  channel: "instagram",
  language: "en-US",
  format: "single",
  headline: "Spring",
  caption: "Caption",
  cta: "Book",
  link: "",
  hashtags: ["#Spring", "spring", "Sale", " ", "a", "b", "c", "d"],
  claims: [
    { text: "$39", factId: FACT },
    { text: "$40", factId: STRANGER },
  ],
  templateKey: "made-up",
  assetId: STRANGER,
  ...extra,
});

describe("what a model returns", () => {
  it("cites only facts it was offered", () => {
    expect(sanitizePost(post(), context, "en").claims).toEqual([
      { text: "$39", factId: FACT },
      { text: "$40", factId: null },
    ]);
  });

  it("uses only assets it was offered, and a template that exists", () => {
    const clean = sanitizePost(post(), context, "en");
    expect(clean.assetId).toBeNull();
    expect(clean.templateKey).toBe("announcement");
    expect(sanitizePost(post({ assetId: ASSET, templateKey: "quote" }), context, "en")).toMatchObject({ assetId: ASSET, templateKey: "quote" });
    expect(sanitizePost(post({ assetId: ASSET }), context, "en").templateKey).toBe("photo-overlay");
  });

  it("takes the language it was asked for, and no empty link", () => {
    expect(sanitizePost(post(), context, "en")).toMatchObject({ language: "en", link: null });
  });

  it("cleans hashtags and keeps the channel's number", () => {
    expect(sanitizePost(post(), context, "en").hashtags).toEqual(["Spring", "spring", "Sale", "a", "b"]);
  });

  it("keeps only letters, digits and underscores in hashtags", () => {
    const dirty = post({ hashtags: ["spring\nsale", "봄 세일", "a\u202Eevil", "#ok_1", "\u0000"] });
    expect(sanitizePost(dirty, context, "en").hashtags).toEqual(["springsale", "봄세일", "aevil", "ok_1"]);
  });

  it("makes a carousel single where the channel takes none or the slide count is wrong", () => {
    const slides = [{ headline: "One" }, { headline: "Two" }, { headline: "Three" }];
    expect(sanitizePost(post({ format: "carousel", slides }), context, "en")).toMatchObject({ format: "carousel", templateKey: "carousel" });
    expect(sanitizePost(post({ channel: "facebook", format: "carousel", slides }), context, "en")).toMatchObject({ format: "single", slides: undefined });
    expect(sanitizePost(post({ format: "carousel", slides: slides.slice(0, 1) }), context, "en").format).toBe("single");
    expect(sanitizePost(post({ format: "single", templateKey: "carousel" }), context, "en").templateKey).toBe("announcement");
  });

  it("lists only sources whose facts it was given", () => {
    const brief = { audience: "a", objective: "o", mainMessage: "m", callToAction: "c", sourcesUsed: [SOURCE, STRANGER, SOURCE] };
    expect(sanitizeBrief(brief, context).sourcesUsed).toEqual([SOURCE]);
  });
});

describe("a draft's channels", () => {
  const brief = { audience: "a", objective: "o", mainMessage: "m", callToAction: "c", sourcesUsed: [] };
  const draft = (channels: PostDraft["channel"][]) => ({
    brief,
    posts: channels.map((channel) => ({ ...post({ channel, assetId: null, templateKey: "announcement" }), hashtags: [] })),
    missing: [],
  });
  const schema = onePostPerChannel(CampaignDraft, ["instagram", "facebook"]);

  it("must be exactly the channels asked for, once each", () => {
    expect(schema.safeParse(draft(["instagram", "facebook"])).success).toBe(true);
    expect(schema.safeParse(draft(["facebook", "instagram"])).success).toBe(true);
    for (const wrong of [["instagram"], ["instagram", "instagram"], ["instagram", "facebook", "bluesky"]] as PostDraft["channel"][][]) {
      const result = schema.safeParse(draft(wrong));
      expect(result.success, wrong.join(",")).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message).join("\n")).toContain("instagram, facebook");
    }
    expect(schema.safeParse(draft([])).success).toBe(false);
  });
});
