import { describe, expect, it } from "vitest";
import { CONTENT_TYPES, type ContentType } from "@/lib/analytics/taxonomy";
import { chooseTemplate, TEMPLATE_KEYS, type TemplateChoice } from "@/lib/campaigns/model";

const single = (contentType: ContentType | null, hasImage: boolean, hasOffer = false): TemplateChoice => ({
  format: "single",
  hasImage,
  contentType,
  tone: null,
  hasOffer,
});

describe("the template a post starts on", () => {
  it("puts every carousel on the carousel set, whatever it is for", () => {
    for (const contentType of [...CONTENT_TYPES, null]) {
      expect(chooseTemplate({ ...single(contentType, true, true), format: "carousel" })).toBe("carousel");
    }
  });

  it("makes an offer the hero of a promotional post", () => {
    expect(chooseTemplate(single("promotional", false, true))).toBe("offer-poster");
    expect(chooseTemplate(single("promotional", true, true))).toBe("offer-badge");
    expect(chooseTemplate(single("promotional", true, false))).toBe("photo-overlay");
    expect(chooseTemplate(single("promotional", false, false))).toBe("spotlight");
  });

  it("follows the content type, showing the photo when there is one", () => {
    const cases: [ContentType | null, string, string][] = [
      ["announcement", "split", "announcement"],
      ["social_proof", "quote", "quote"],
      ["entertaining", "sticker", "sticker"],
      ["interactive", "sticker", "sticker"],
      ["inspirational", "photo-overlay", "editorial"],
      ["behind_the_scenes", "split", "editorial"],
      ["informative", "split", "editorial"],
      [null, "photo-overlay", "announcement"],
    ];
    for (const [contentType, withPhoto, without] of cases) {
      expect(chooseTemplate(single(contentType, true))).toBe(withPhoto);
      expect(chooseTemplate(single(contentType, false))).toBe(without);
    }
  });

  it("only offers templates for offers to promotional posts", () => {
    // An offer in, say, an announcement does not change its look.
    expect(chooseTemplate(single("announcement", false, true))).toBe("announcement");
    expect(chooseTemplate(single("social_proof", true, true))).toBe("quote");
  });

  it("always names a known template, and never the carousel set for a single post", () => {
    for (const contentType of [...CONTENT_TYPES, null]) {
      for (const hasImage of [true, false]) {
        for (const hasOffer of [true, false]) {
          const key = chooseTemplate(single(contentType, hasImage, hasOffer));
          expect(TEMPLATE_KEYS).toContain(key);
          expect(key).not.toBe("carousel");
        }
      }
    }
  });

  it("does not depend on the tone", () => {
    for (const tone of ["playful", "warm", "professional", "bold", null] as const) {
      expect(chooseTemplate({ ...single("inspirational", false), tone })).toBe("editorial");
    }
  });
});
