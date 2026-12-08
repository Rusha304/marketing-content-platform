import { describe, expect, it } from "vitest";
import { draftPrompt, polishPrompt, rewritePrompt, transcreatePrompt } from "@/lib/ai/campaign-prompts";
import type { PostDraft } from "@/lib/ai/schemas";
import type { ContextFact, GenerationContext } from "@/lib/campaigns/context";
import { LEFT_OUT, leftOut } from "@/lib/campaigns/sanitize";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import { missingFields } from "@/lib/facts/checklist";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const fact = (n: number, extra: Partial<ContextFact>): ContextFact => ({
  id: id(n),
  sourceId: id(90),
  page: null,
  subject: "Serum",
  attribute: "feature",
  valueText: "",
  valueNumber: null,
  currency: null,
  valueDate: null,
  ...extra,
});

const PRICE = fact(10, { attribute: "price", valueText: "$34.99 for 30 ml", valueNumber: 34.99, currency: "USD" });
const INSTALL = fact(11, {
  subject: "Installation",
  attribute: "feature",
  valueText: "Free installation for every customer in the Greater Seoul metropolitan area",
});
const END = fact(12, { attribute: "promo_end_date", valueText: "3 April 2027", valueDate: "2027-04-03" });
const KEPT = fact(20, { attribute: "feature", valueText: "Fragrance-free and tested on sensitive skin" });

function context(extra: Partial<GenerationContext> = {}, campaign: Partial<GenerationContext["campaign"]> = {}): GenerationContext {
  return {
    campaign: {
      id: id(1),
      workspaceId: id(2),
      name: "Serum launch",
      audience: "Skincare fans",
      objective: "promotion",
      objectiveDetails: null,
      desiredAction: "learn_more",
      targetUrl: "https://example.test/serum",
      keyMessage: null,
      channels: ["instagram"],
      languages: ["en"],
      contentType: null,
      tone: null,
      excludedFactIds: [PRICE.id, INSTALL.id],
      excludedAttributes: [],
      ...campaign,
    },
    facts: [KEPT],
    excluded: [PRICE, INSTALL],
    chunks: [
      {
        id: id(30),
        sourceId: id(90),
        page: 2,
        content: "Our new serum costs USD 34.99.\nFREE installation for every customer in the Greater\nSeoul metropolitan area. Results in 4 weeks.",
      },
    ],
    style: { tone: { voice: "Warm, never pushy", traits: ["kind"], avoid: [] }, visual: { palette: ["#0b3d91", "#e8a33d"], imagery: "", layout: "" } },
    voiceNotes: "We never shout about the $34.99 price.",
    assets: [{ id: id(40), description: "Bottle beside a sign reading $34.99", role: "product", focus: null, colors: [] }],
    backgrounds: [],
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
  headline: "Serum",
  caption: "Now just $34.99.",
  cta: "Shop now",
  link: null,
  hashtags: [],
  claims: [],
  templateKey: "announcement",
  assetId: null,
};

describe("what the owner left out, taken out of what the writer reads", () => {
  const { hide } = leftOut([PRICE, INSTALL]);

  it("takes out a value however it is written", () => {
    expect(hide("Only USD 34.99 a bottle")).toBe(`Only ${LEFT_OUT} a bottle`);
    expect(hide("Only $34.99 a bottle")).toBe(`Only ${LEFT_OUT} a bottle`);
  });

  it("takes out a long wording even when it is cased differently and broken across lines", () => {
    const text = "Good news. FREE installation for every customer in the Greater\nSeoul   metropolitan area, from May.";
    expect(hide(text)).toBe(`Good news. ${LEFT_OUT}, from May.`);
  });

  it("leaves other values and words alone", () => {
    expect(hide("Results in 4 weeks, or 35 dollars back.")).toBe("Results in 4 weeks, or 35 dollars back.");
    expect(hide("Free delivery")).toBe("Free delivery");
  });

  it("takes out a short wording only as a word of its own, but with Korean particles attached", () => {
    const gold = leftOut([fact(13, { attribute: "terms", valueText: "Gold" })]);
    expect(gold.hide("Golden hour for Gold members")).toBe(`Golden hour for ${LEFT_OUT} members`);
    const korean = leftOut([fact(14, { attribute: "feature", valueText: "무료 설치" })]);
    expect(korean.hide("서울 전 지역 무료 설치를 해 드립니다")).toBe(`서울 전 지역 ${LEFT_OUT}를 해 드립니다`);
  });

  it("finds a filed value written another way, in Korean too", () => {
    const won = leftOut([fact(15, { attribute: "price", valueText: "39,000 KRW", valueNumber: 39000, currency: "KRW" })]);
    expect(won.hide("월 39,000원 할인")).toBe(`월 ${LEFT_OUT} 할인`);
  });

  it("reads dates the way the campaign's readers write them", () => {
    expect(leftOut([END], ["en-GB"]).hide("Ends 03/04/2027.")).toBe(`Ends ${LEFT_OUT}.`);
    expect(leftOut([END]).hide("Ends 3 April 2027.")).toBe(`Ends ${LEFT_OUT}.`);
  });

  it("changes nothing when nothing was left out", () => {
    const none = leftOut([]);
    expect(none.hide("Only $34.99")).toBe("Only $34.99");
    expect(none.states(PRICE)).toBe(false);
  });

  it("knows a kept fact that repeats a left-out value", () => {
    const left = leftOut([END]);
    expect(left.states(fact(16, { attribute: "terms", valueText: "Offer ends 3 April 2027" }))).toBe(true);
    expect(left.states(KEPT)).toBe(false);
  });
});

describe("the writer's prompts", () => {
  const prompts = {
    draft: draftPrompt(context(), "en"),
    transcreate: transcreatePrompt(
      context(),
      { audience: "Skincare fans", objective: "Sell", mainMessage: "Glow for $34.99", callToAction: "Shop", sourcesUsed: [id(90)] },
      "ko",
    ),
    rewrite: rewritePrompt(context(), POST, "Make it shorter"),
    polish: polishPrompt(context(), POST, ["Too long"]),
  };

  it.each(Object.entries(prompts))("%s: never shows a left-out value from the material", (_, prompt) => {
    const material = prompt.split("<<<current post")[0]!;
    expect(material).not.toContain("34.99");
    expect(material.toLowerCase()).not.toContain("installation for every customer");
    expect(material).toContain(LEFT_OUT);
    expect(material).toContain("Results in 4 weeks");
  });

  it.each(Object.entries(prompts))("%s: keeps ids, kept facts, the link and colours exactly", (_, prompt) => {
    expect(prompt).toContain(`id=${KEPT.id} | Serum | feature | ${KEPT.valueText}`);
    expect(prompt).toContain(`id=${id(40)} | product | Bottle beside a sign reading ${LEFT_OUT}`);
    expect(prompt).toContain("link: https://example.test/serum");
    expect(prompt).toContain("#0b3d91");
  });

  it.each(Object.entries(prompts))("%s: says what was left out, by subject, with no placeholder for it", (_, prompt) => {
    expect(prompt).toContain("- Serum (price)");
    expect(prompt).toContain("- Installation (feature)");
    expect(prompt).toContain("write no placeholder token for them");
    expect(prompt).toContain(`never write ${LEFT_OUT}`);
  });

  it("keeps the brief's source ids", () => {
    expect(prompts.transcreate).toContain(id(90));
    expect(prompts.transcreate).toContain(`Glow for ${LEFT_OUT}`);
  });

  it("gives the post being changed as it is", () => {
    expect(prompts.rewrite).toContain('"caption":"Now just $34.99."');
    expect(prompts.polish).toContain('"caption":"Now just $34.99."');
  });

  it("takes a left-out value out of a kept fact, filed values and all", () => {
    const terms = fact(21, { attribute: "terms", valueText: "Offer ends 3 April 2027", valueDate: "2027-04-03" });
    const prompt = draftPrompt(context({ facts: [KEPT, terms], excluded: [END] }, { excludedFactIds: [], excludedAttributes: ["promo_end_date"] }), "en");
    expect(prompt).toContain(`id=${terms.id} | Serum | terms | Offer ends ${LEFT_OUT}`);
    expect(prompt).not.toContain("2027-04-03");
    expect(prompt).toContain("- any promo end date");
  });

  it("are unchanged when the owner left nothing out", () => {
    const prompt = draftPrompt(context({ excluded: [] }, { excludedFactIds: [] }), "en");
    expect(prompt).toContain("USD 34.99");
    expect(prompt).not.toContain(LEFT_OUT);
    expect(prompt).not.toContain("leave these out");
  });
});

describe("a detail the owner left out is not missing", () => {
  const facts = (...attributes: string[]) => attributes.map((attribute) => ({ attribute: attribute as never }));

  it("when they switch off prices and there is no discount", () => {
    expect(missingFields("promotion", "buy", facts("promo_end_date", "terms"), "https://shop.test", ["price"])).toEqual([]);
  });

  it("when they switch off the one fact that gave it", () => {
    expect(missingFields("promotion", "buy", facts("price", "promo_end_date"), "https://shop.test", [], facts("terms"))).toEqual([]);
  });

  it("and the prompt then asks for no placeholder", () => {
    const missing = missingFields("promotion", "learn_more", facts("promo_end_date", "terms"), "https://shop.test", [], [PRICE]);
    const prompt = draftPrompt(context({ missing }), "en");
    expect(prompt).not.toContain("{{confirm:price}}");
  });
});
