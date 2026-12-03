import { describe, expect, it } from "vitest";
import { mockDraftCampaign, mockRewrite, type ChannelLimits, type DraftInput } from "@/lib/ai/mock-campaign";
import { wordsFor } from "@/lib/ai/mock-words";
import { CampaignDraft } from "@/lib/ai/schemas";
import { CHANNELS, type Channel, type FactValue } from "@/lib/campaigns/model";
import { placeholder } from "@/lib/facts/placeholders";
import { unmatchedClaims } from "@/lib/facts/verify";

// The offline writer in the six content languages: native wording, each
// language's own way of writing money, discounts and dates, and copy that
// the claim check passes with nothing but the facts it cites.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LIMITS: Record<Channel, ChannelLimits> = {
  bluesky: { maxLength: 300, graphemes: true, maxHashtags: 3, carousel: null },
  linkedin: { maxLength: 3000, graphemes: false, maxHashtags: 5, carousel: null },
  instagram: { maxLength: 2200, graphemes: false, maxHashtags: 30, carousel: { min: 2, max: 10 } },
  facebook: { maxLength: 63206, graphemes: false, maxHashtags: 10, carousel: { min: 2, max: 10 } },
};

const fact = (n: number, values: Partial<FactValue> & Pick<FactValue, "attribute" | "valueText">): FactValue => ({
  id: id(n),
  subject: "Spring sale",
  valueNumber: null,
  currency: null,
  valueDate: null,
  ...values,
});

const DISCOUNT = fact(1, { attribute: "discount", valueText: "20% off", valueNumber: 20 });
const END = fact(2, { attribute: "promo_end_date", valueText: "March 31, 2027", valueDate: "2027-03-31" });
const PHONE = fact(3, { subject: "Bookings", attribute: "contact", valueText: "02-123-4567" });
const PRICES: Record<string, FactValue> = {
  en: fact(10, { subject: "Pro plan", attribute: "price", valueText: "$49", valueNumber: 49, currency: "USD" }),
  ko: fact(11, { subject: "Pro plan", attribute: "price", valueText: "₩39,000", valueNumber: 39000, currency: "KRW" }),
  es: fact(12, { subject: "Pro plan", attribute: "price", valueText: "€12,999.99", valueNumber: 12999.99, currency: "EUR" }),
  ja: fact(13, { subject: "Pro plan", attribute: "price", valueText: "¥1,299", valueNumber: 1299, currency: "JPY" }),
  "zh-Hans": fact(14, { subject: "Pro plan", attribute: "price", valueText: "¥1,299", valueNumber: 1299, currency: "CNY" }),
  hi: fact(15, { subject: "Pro plan", attribute: "price", valueText: "₹129,999", valueNumber: 129999, currency: "INR" }),
};

const LANGUAGES = ["en", "ko", "es", "ja", "zh-Hans", "hi"] as const;

function input(language: string, overrides: Partial<DraftInput> = {}): DraftInput {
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
    },
    language,
    facts: [PRICES[language]!, DISCOUNT, END, PHONE],
    missing: ["terms"],
    assets: [],
    sourceIds: [],
    limits: LIMITS,
    ...overrides,
  };
}

describe.each(LANGUAGES)("writing in %s", (language) => {
  const draft = mockDraftCampaign(input(language));

  it("is a valid draft, one post per channel, in that language", () => {
    expect(CampaignDraft.parse(draft).posts.map((post) => post.channel)).toEqual([...CHANNELS]);
    for (const post of draft.posts) expect(post.language).toBe(language);
  });

  it("states nothing the facts it cites do not back", () => {
    for (const post of draft.posts) {
      const cited = new Set(post.claims.map((claim) => claim.factId));
      const facts = input(language).facts.filter((f) => cited.has(f.id));
      const fields = [
        { field: "headline" as const, text: post.headline },
        { field: "caption" as const, text: post.caption.replaceAll(placeholder("terms"), " ") },
        { field: "cta" as const, text: post.cta },
        ...(post.slides ?? []).map((slide) => ({ field: "slide" as const, text: `${slide.headline}\n${slide.body ?? ""}`.replaceAll(placeholder("terms"), " ") })),
        ...post.hashtags.map((tag) => ({ field: "hashtag" as const, text: `#${tag}` })),
      ];
      expect(unmatchedClaims(fields, { facts, texts: ["https://example.test/book", "Spring Sale"] }, { language }).map((claim) => claim.text)).toEqual([]);
    }
  });

  it("keeps the missing detail's placeholder", () => {
    for (const post of draft.posts) expect(post.caption).toContain(placeholder("terms"));
  });

  it("explains the missing detail in that language", () => {
    expect(draft.missing).toEqual([{ field: "terms", reason: wordsFor(language).reason.terms }]);
  });

  it("matches the snapshot", () => {
    const facebook = draft.posts.find((post) => post.channel === "facebook")!;
    expect({ headline: facebook.headline, caption: facebook.caption, cta: facebook.cta, hashtags: facebook.hashtags }).toMatchSnapshot();
  });
});

describe("each language's own forms", () => {
  const caption = (language: string) => mockDraftCampaign(input(language)).posts.find((post) => post.channel === "facebook")!.caption;

  it("Spanish: a space before the percent sign, the date written out, thousands with a dot", () => {
    expect(caption("es")).toMatch(/20\u00a0% de descuento/);
    expect(caption("es")).toContain("31 de marzo de 2027");
    expect(caption("es")).toMatch(/12\.999,99\u00a0€/);
  });

  it("Japanese: です/ます, yen after the number, and オフ", () => {
    expect(caption("ja")).toContain("20%オフ");
    expect(caption("ja")).toContain("1,299円");
    expect(caption("ja")).toContain("2027年3月31日までです。");
  });

  it("Chinese: a discount as 折, yuan after the number", () => {
    expect(caption("zh-Hans")).toContain("8折优惠");
    expect(caption("zh-Hans")).toContain("1,299元");
    expect(caption("zh-Hans")).toContain("2027年3月31日");
  });

  it("Hindi: rupees in Indian grouping, the date written out, the danda", () => {
    expect(caption("hi")).toContain("₹1,29,999");
    expect(caption("hi")).toContain("31 मार्च 2027");
    expect(caption("hi")).toMatch(/।/);
  });

  it("Korean keeps won after the number", () => {
    expect(caption("ko")).toContain("39,000원");
  });

  it("writes traditional Chinese and other languages in English, with their own number formats", () => {
    expect(wordsFor("zh-Hant")).toBe(wordsFor("en"));
    expect(wordsFor("zh-TW")).toBe(wordsFor("en"));
    expect(wordsFor("zh")).toBe(wordsFor("zh-Hans"));
    expect(wordsFor("fr")).toBe(wordsFor("en"));
  });
});

describe("formal rewrites in every language", () => {
  it.each(LANGUAGES)("%s keeps every cited fact", (language) => {
    const post = mockDraftCampaign(input(language)).posts.find((p) => p.channel === "linkedin")!;
    const { post: formal } = mockRewrite({ ...input(language), post, instruction: "more formal" });
    expect(formal.claims.map((claim) => claim.factId).sort()).toEqual(post.claims.map((claim) => claim.factId).sort());
    expect(formal.caption).not.toBe(post.caption);
  });
});
