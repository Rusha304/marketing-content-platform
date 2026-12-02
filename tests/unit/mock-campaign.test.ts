import { describe, expect, it } from "vitest";
import {
  mockDraftCampaign,
  mockRewrite,
  mockTranscreate,
  type ChannelLimits,
  type DraftInput,
} from "@/lib/ai/mock-campaign";
import { CampaignDraft, onePostPerChannel, Rewrite, Transcreation, type PostDraft } from "@/lib/ai/schemas";
import { CHANNELS, DESIRED_ACTIONS, type Channel, type FactValue } from "@/lib/campaigns/model";
import { placeholder, placeholdersIn } from "@/lib/facts/placeholders";

// Fixture ids must pass z.uuid(), which checks the version and variant digits.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LIMITS: Record<Channel, ChannelLimits> = {
  bluesky: { maxLength: 300, graphemes: true, maxHashtags: 3, carousel: null },
  linkedin: { maxLength: 3000, graphemes: false, maxHashtags: 5, carousel: null },
  instagram: { maxLength: 2200, graphemes: false, maxHashtags: 30, carousel: { min: 2, max: 10 } },
  facebook: { maxLength: 63206, graphemes: false, maxHashtags: 10, carousel: { min: 2, max: 10 } },
};

const fact = (n: number, values: Partial<FactValue> & Pick<FactValue, "attribute" | "valueText">): FactValue => ({
  id: id(n),
  subject: "Spring menu",
  valueNumber: null,
  currency: null,
  valueDate: null,
  ...values,
});

const WON = fact(1, { attribute: "price", valueText: "₩39,000", valueNumber: 39000, currency: "KRW" });
const DISCOUNT = fact(2, { subject: "Spring sale", attribute: "discount", valueText: "20% off", valueNumber: 20 });
const END = fact(3, { subject: "Spring sale", attribute: "promo_end_date", valueText: "March 31, 2027", valueDate: "2027-03-31" });
const PHONE = fact(4, { subject: "Bookings", attribute: "contact", valueText: "02-123-4567" });
const DOLLARS = fact(5, { subject: "Pro plan", attribute: "price", valueText: "$49", valueNumber: 49, currency: "USD" });

type Overrides = Partial<Omit<DraftInput, "campaign">> & { campaign?: Partial<DraftInput["campaign"]> };

function input(overrides: Overrides = {}): DraftInput {
  const { campaign, ...rest } = overrides;
  return {
    campaign: {
      name: "Spring Sale",
      audience: "Local families who eat out at weekends",
      objective: "promotion",
      objectiveDetails: "Fill weekday tables this spring",
      desiredAction: "book",
      targetUrl: "https://example.test/book",
      keyMessage: "Fresh seasonal dishes for the whole family",
      channels: [...CHANNELS],
      ...campaign,
    },
    language: "en",
    facts: [WON, DISCOUNT, END, PHONE],
    missing: ["terms"],
    assets: [
      { id: id(101), description: "A plate of pasta" },
      { id: id(102), description: "Spring flowers on a table" },
    ],
    sourceIds: [id(201), id(202)],
    limits: LIMITS,
    ...rest,
  };
}

const post = (draft: { posts: PostDraft[] }, channel: Channel) => draft.posts.find((p) => p.channel === channel)!;

/** Everything a post shows as text, apart from the link and hashtags. */
const copyOf = (p: PostDraft) =>
  [p.headline, p.caption, p.cta, ...(p.slides ?? []).flatMap((slide) => [slide.headline, slide.body ?? ""])].join("\n");

const lines = (p: PostDraft) => [p.caption, ...(p.slides ?? []).map((slide) => slide.body ?? "")].flatMap((text) => text.split("\n"));

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

/** The length the channel counts, computed here independently of the module. */
function counted(p: PostDraft, limits: ChannelLimits): number {
  const text = p.caption + " " + p.hashtags.map((h) => "#" + h).join(" ") + (p.link ? " " + p.link : "");
  return limits.graphemes ? [...segmenter.segment(text)].length : text.length;
}

/** How the rules say a fact's value is written, computed here with Intl. */
function rendered(f: FactValue, language: string): string {
  if (f.valueNumber !== null && f.currency) {
    const maximumFractionDigits = Number.isInteger(f.valueNumber) ? 0 : 2;
    if (language.startsWith("ko") && f.currency === "KRW") {
      return `${new Intl.NumberFormat(language, { maximumFractionDigits }).format(f.valueNumber)}원`;
    }
    return new Intl.NumberFormat(language, { style: "currency", currency: f.currency, maximumFractionDigits }).format(f.valueNumber);
  }
  if (f.attribute === "discount" && f.valueNumber !== null && f.valueText.includes("%")) return `${f.valueNumber}%`;
  if (f.valueDate) return new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(f.valueDate));
  return f.valueText;
}

/**
 * Every digit sequence in the copy must sit in a claim that cites a fact whose
 * own value holds that sequence: no number is written without its fact.
 */
function expectNumbersCited(p: PostDraft, facts: FactValue[]) {
  const byId = new Map(facts.map((f) => [f.id, f]));
  for (const digits of copyOf(p).match(/\d+/g) ?? []) {
    const backed = p.claims.some((claim) => {
      const cited = claim.factId ? byId.get(claim.factId) : undefined;
      return cited !== undefined && claim.text.includes(digits) && rendered(cited, p.language).includes(digits);
    });
    expect(backed, `"${digits}" in the ${p.channel} copy has no claim citing its fact`).toBe(true);
  }
}

/** Every fact the copy states is cited with its id, in a claim quoting the value as written. */
function expectFactsCited(p: PostDraft, facts: FactValue[]) {
  const copy = copyOf(p);
  for (const f of facts) {
    const value = rendered(f, p.language);
    if (!copy.includes(value)) continue;
    expect(
      p.claims.some((claim) => claim.factId === f.id && claim.text.includes(value)),
      `${value} is written without a claim for its fact`,
    ).toBe(true);
  }
}

describe("mockDraftCampaign: shape", () => {
  it("passes the CampaignDraft schema in English and Korean", () => {
    expect(() => CampaignDraft.parse(mockDraftCampaign(input()))).not.toThrow();
    expect(() => CampaignDraft.parse(mockDraftCampaign(input({ language: "ko" })))).not.toThrow();
  });

  it("writes exactly one post per channel, in the campaign's order, in the requested language", () => {
    const channels: Channel[] = ["instagram", "bluesky", "facebook"];
    const draft = mockDraftCampaign(input({ language: "ko", campaign: { channels } }));
    expect(() => onePostPerChannel(CampaignDraft, channels).parse(draft)).not.toThrow();
    expect(draft.posts.map((p) => p.channel)).toEqual(channels);
    expect(draft.posts.every((p) => p.language === "ko")).toBe(true);
  });

  it("writes one post for a channel listed twice", () => {
    const draft = mockDraftCampaign(input({ campaign: { channels: ["linkedin", "linkedin"] } }));
    expect(draft.posts.map((p) => p.channel)).toEqual(["linkedin"]);
  });

  it("summarises the brief from the form and lists the sources used", () => {
    const { brief } = mockDraftCampaign(input());
    expect(brief.audience).toBe("Local families who eat out at weekends");
    expect(brief.objective).toBe("Promotion: Fill weekday tables this spring");
    expect(brief.mainMessage).toBe("Fresh seasonal dishes for the whole family");
    expect(brief.callToAction).toBe("Book now: https://example.test/book");
    expect(brief.sourcesUsed).toEqual([id(201), id(202)]);
  });

  it("gives every post the same headline and the campaign's link", () => {
    const draft = mockDraftCampaign(input());
    expect(new Set(draft.posts.map((p) => p.headline))).toEqual(new Set(["Spring Sale"]));
    expect(draft.posts.every((p) => p.link === "https://example.test/book")).toBe(true);
  });

  it("leaves the link empty when the campaign has none, or only an unusable one", () => {
    expect(mockDraftCampaign(input({ campaign: { targetUrl: null } })).posts.every((p) => p.link === null)).toBe(true);
    expect(mockDraftCampaign(input({ campaign: { targetUrl: "example dot test" } })).posts.every((p) => p.link === null)).toBe(true);
  });
});

describe("mockDraftCampaign: language", () => {
  it("writes English with amounts, percentages and dates formatted for English", () => {
    const linkedin = post(mockDraftCampaign(input({ facts: [DOLLARS, DISCOUNT, END] })), "linkedin");
    expect(linkedin.caption).toContain("Pro plan: $49.");
    expect(linkedin.caption).toContain("Spring sale: 20% off.");
    expect(linkedin.caption).toContain("Offer ends March 31, 2027.");
    expect(linkedin.caption).toContain("Spring Sale: don't miss out!");
    expect(linkedin.cta).toBe("Book now");
  });

  it("writes natural Korean, with won as 39,000원 and Korean dates", () => {
    const draft = mockDraftCampaign(input({ language: "ko", campaign: { name: "봄 세일", keyMessage: "온 가족이 즐기는 제철 요리" } }));
    const linkedin = post(draft, "linkedin");
    expect(linkedin.caption).toMatch(/[가-힣]/);
    expect(linkedin.caption).toContain("39,000원");
    expect(linkedin.caption).not.toContain("₩");
    expect(linkedin.caption).toContain("2027년 3월 31일까지 진행돼요!");
    expect(linkedin.caption).toContain("봄 세일, 놓치지 마세요!");
    expect(linkedin.caption).toContain("지금 예약하세요!");
    expect(linkedin.cta).toBe("지금 예약하세요");
    expect(linkedin.headline).toBe("봄 세일");
    expect(draft.missing[0]!.reason).toMatch(/[가-힣]/);
  });

  it("writes won with the currency symbol in English copy", () => {
    expect(post(mockDraftCampaign(input()), "linkedin").caption).toContain("Spring menu: ₩39,000.");
  });

  it("keeps cents only when an amount has them", () => {
    const cents = fact(6, { subject: "Starter plan", attribute: "price", valueText: "$49.50", valueNumber: 49.5, currency: "USD" });
    const caption = post(mockDraftCampaign(input({ facts: [DOLLARS, cents] })), "linkedin").caption;
    expect(caption).toContain("$49.50");
    expect(caption).toContain("Pro plan: $49.");
    expect(caption).not.toContain("$49.00");
  });

  it("writes English text under any other language tag, with amounts and dates formatted for that tag", () => {
    const euros = fact(7, { subject: "Menu", attribute: "price", valueText: "39 €", valueNumber: 39, currency: "EUR" });
    const linkedin = post(mockDraftCampaign(input({ language: "fr", facts: [euros, END] })), "linkedin");
    expect(linkedin.language).toBe("fr");
    expect(linkedin.cta).toBe("Book now");
    expect(linkedin.caption).toContain(rendered(euros, "fr"));
    expect(linkedin.caption).toContain(`Offer ends ${rendered(END, "fr")}.`);
    expect(rendered(END, "fr")).toBe("31 mars 2027");
  });

  it("formats in English for a tag Intl does not know, rather than the machine's locale", () => {
    const linkedin = post(mockDraftCampaign(input({ language: "zz", facts: [END] })), "linkedin");
    expect(linkedin.language).toBe("zz");
    expect(linkedin.caption).toContain("Offer ends March 31, 2027.");
  });
});

describe("mockDraftCampaign: facts only", () => {
  it("backs every number in every post with a claim citing its fact, in English and Korean", () => {
    for (const language of ["en", "ko"]) {
      const facts = [WON, DOLLARS, DISCOUNT, END, PHONE];
      const draft = mockDraftCampaign(input({ language, facts }));
      for (const p of draft.posts) {
        expectNumbersCited(p, facts);
        expectFactsCited(p, facts);
      }
    }
  });

  it("cites each fact it writes with that fact's id and the value as written", () => {
    const linkedin = post(mockDraftCampaign(input()), "linkedin");
    expect(linkedin.claims).toEqual([
      { text: "Spring menu: ₩39,000.", factId: WON.id },
      { text: "Spring sale: 20% off.", factId: DISCOUNT.id },
      { text: "Offer ends March 31, 2027.", factId: END.id },
      { text: "Contact: 02-123-4567", factId: PHONE.id },
    ]);
  });

  it("drops numbers from the campaign name and key message", () => {
    const draft = mockDraftCampaign(
      input({ facts: [DISCOUNT], campaign: { name: "Spring Sale 2026", keyMessage: "3 reasons to visit, open 24/7" } }),
    );
    for (const p of draft.posts) {
      expect(copyOf(p)).not.toMatch(/2026|\b3\b|24|\b7\b/);
      expect(p.headline).toBe("Spring Sale");
      expectNumbersCited(p, [DISCOUNT]);
    }
  });

  it("falls back to a stock headline when the name is only a number", () => {
    expect(post(mockDraftCampaign(input({ campaign: { name: "2026" } })), "linkedin").headline).toBe("A special offer");
  });

  it("leaves out a subject that holds a number, since it may carry another fact's value", () => {
    const messy = fact(8, { subject: "Pro plan 2 months for", attribute: "price", valueText: "$19", valueNumber: 19, currency: "USD" });
    const linkedin = post(mockDraftCampaign(input({ facts: [messy] })), "linkedin");
    expect(linkedin.caption).toContain("Price: $19.");
    expect(linkedin.caption).not.toContain("months");
    expectNumbersCited(linkedin, [messy]);
  });

  it("writes a discount as a percentage only when the source says it is one", () => {
    const off = fact(9, { subject: "Lunch", attribute: "discount", valueText: "10 off any main", valueNumber: 10 });
    const caption = post(mockDraftCampaign(input({ facts: [off] })), "linkedin").caption;
    expect(caption).not.toContain("10%");
    expect(caption).toContain("Lunch: 10 off any main.");
  });

  it("makes hashtags from words of the name and fact subjects, letters only, each once", () => {
    const draft = mockDraftCampaign(input({ campaign: { name: "Spring Sale 2026 24/7" } }));
    expect(post(draft, "instagram").hashtags).toEqual(["Spring", "Sale", "menu", "Bookings"]);
    for (const p of draft.posts) {
      expect(p.hashtags.length).toBeLessThanOrEqual(LIMITS[p.channel].maxHashtags);
      expect(p.hashtags.every((tag) => /^\p{L}+$/u.test(tag))).toBe(true);
      expect(new Set(p.hashtags.map((tag) => tag.toLowerCase())).size).toBe(p.hashtags.length);
    }
    expect(post(draft, "bluesky").hashtags).toEqual(["Spring", "Sale", "menu"]);
  });

  it("keeps a one-letter Korean word as a hashtag and matches an asset by it", () => {
    const draft = mockDraftCampaign(
      input({
        language: "ko",
        facts: [WON],
        campaign: { name: "봄 세일", keyMessage: null },
        assets: [{ id: id(101), description: "파스타 한 접시" }, { id: id(105), description: "봄 꽃 테이블" }],
      }),
    );
    expect(post(draft, "linkedin").hashtags.slice(0, 2)).toEqual(["봄", "세일"]);
    expect(post(draft, "linkedin").assetId).toBe(id(105));
  });

  it("writes no hashtags for a channel that takes none", () => {
    const draft = mockDraftCampaign(input({ limits: { ...LIMITS, linkedin: { ...LIMITS.linkedin, maxHashtags: 0 } } }));
    expect(post(draft, "linkedin").hashtags).toEqual([]);
  });
});

describe("mockDraftCampaign: missing details", () => {
  it("puts a placeholder in every caption for each missing detail, and lists each with a reason", () => {
    const draft = mockDraftCampaign(input({ facts: [WON], missing: ["promo_end_date", "terms", "terms"] }));
    for (const p of draft.posts) {
      expect(placeholdersIn(p.caption)).toEqual(["promo_end_date", "terms"]);
    }
    expect(draft.missing.map((m) => m.field)).toEqual(["promo_end_date", "terms"]);
    expect(draft.missing.every((m) => m.reason.length > 0)).toBe(true);
  });

  it("writes the placeholder where the detail would go, in English and Korean", () => {
    const en = post(mockDraftCampaign(input({ facts: [WON], missing: ["promo_end_date"] })), "linkedin");
    expect(en.caption).toContain("Offer ends {{confirm:promo_end_date}}.");
    const ko = post(mockDraftCampaign(input({ language: "ko", facts: [WON], missing: ["promo_end_date"] })), "linkedin");
    expect(ko.caption).toContain("{{confirm:promo_end_date}}까지");
  });

  it("puts a missing link into the call to action", () => {
    const draft = mockDraftCampaign(
      input({ facts: [WON], missing: ["link"], campaign: { desiredAction: "learn_more", targetUrl: null } }),
    );
    expect(post(draft, "linkedin").caption).toContain("Learn more at {{confirm:link}}");
    expect(post(draft, "linkedin").link).toBeNull();
  });

  it("writes no placeholder and lists nothing when no detail is missing", () => {
    const draft = mockDraftCampaign(input({ missing: [] }));
    expect(draft.missing).toEqual([]);
    for (const p of draft.posts) expect(copyOf(p)).not.toContain("{{confirm:");
  });
});

describe("mockDraftCampaign: call to action", () => {
  it("follows the desired action, in English and Korean", () => {
    const cta = (language: string) =>
      DESIRED_ACTIONS.map((desiredAction) => post(mockDraftCampaign(input({ language, campaign: { desiredAction } })), "linkedin").cta);
    const english = cta("en");
    const korean = cta("ko");
    expect(new Set(english).size).toBe(DESIRED_ACTIONS.length);
    expect(new Set(korean).size).toBe(DESIRED_ACTIONS.length);
    expect(english[DESIRED_ACTIONS.indexOf("learn_more")]).toBe("Learn more");
    expect(korean[DESIRED_ACTIONS.indexOf("buy")]).toBe("지금 구매하세요");
  });

  it("ends the caption with the call to action", () => {
    const linkedin = post(mockDraftCampaign(input({ missing: [] })), "linkedin");
    expect(linkedin.caption.split("\n").at(-1)).toBe("Book now!");
  });
});

describe("mockDraftCampaign: channel limits", () => {
  const longFeature = fact(10, { subject: "Menu", attribute: "feature", valueText: `${"Slow-cooked seasonal vegetables ".repeat(13)}`.trim() });
  const longTerms = fact(11, { subject: "Offer", attribute: "terms", valueText: `${"Valid for dine-in only. ".repeat(19)}`.trim() });
  const tooLong = fact(12, { subject: "Story", attribute: "other", valueText: "Our kitchen ".repeat(170).trim() });
  const facts = [WON, DISCOUNT, END, PHONE, longFeature, longTerms, tooLong];

  it("keeps every post within its limit with very long facts and a 300-grapheme Bluesky", () => {
    for (const language of ["en", "ko"]) {
      const draft = mockDraftCampaign(input({ language, facts, missing: ["promo_start_date", "hours"] }));
      expect(() => CampaignDraft.parse(draft)).not.toThrow();
      for (const p of draft.posts) {
        expect(counted(p, LIMITS[p.channel])).toBeLessThanOrEqual(LIMITS[p.channel].maxLength);
        expect(placeholdersIn(p.caption)).toEqual(["promo_start_date", "hours"]);
        expectNumbersCited(p, facts);
      }
      expect(counted(post(draft, "bluesky"), LIMITS.bluesky)).toBeGreaterThan(100);
    }
  });

  it("drops whole sentences, never part of a fact", () => {
    const draft = mockDraftCampaign(input({ facts }));
    for (const p of draft.posts) {
      const written = lines(p);
      for (const claim of p.claims) expect(written).toContain(claim.text);
    }
    const bluesky = post(draft, "bluesky");
    expect(bluesky.caption).not.toContain("Slow-cooked");
    expect(bluesky.caption).toContain("Spring menu: ₩39,000.");
  });

  it("leaves out a fact too long to quote in a claim", () => {
    const draft = mockDraftCampaign(input({ facts }));
    for (const p of draft.posts) {
      expect(copyOf(p)).not.toContain("Our kitchen");
      expect(p.claims.some((claim) => claim.factId === tooLong.id)).toBe(false);
    }
    expect(post(draft, "facebook").caption).toContain(longFeature.valueText);
  });

  it("drops optional sentences before hashtags, and hashtags before facts", () => {
    const full = post(mockDraftCampaign(input({ facts: [WON, DISCOUNT, END, PHONE] })), "linkedin");
    const factLines = full.claims.length;
    const seen = { optionalDropped: false, hashtagsDropped: false, factsDropped: false };
    for (let maxLength = 120; maxLength <= 420; maxLength += 5) {
      const limits = { ...LIMITS, linkedin: { ...LIMITS.linkedin, maxLength, maxHashtags: 3 } };
      const p = post(mockDraftCampaign(input({ facts: [WON, DISCOUNT, END, PHONE], limits })), "linkedin");
      const optional = p.caption.includes("don't miss out") || p.caption.includes("Fresh seasonal");
      if (p.hashtags.length < 3) expect(optional, `optional sentence kept at ${maxLength}`).toBe(false);
      if (p.claims.length < factLines) expect(p.hashtags, `hashtags kept at ${maxLength}`).toEqual([]);
      expect(p.caption).toContain(placeholder("terms"));
      expect(counted(p, limits.linkedin)).toBeLessThanOrEqual(maxLength);
      if (!optional && p.hashtags.length === 3) seen.optionalDropped = true;
      if (p.hashtags.length < 3 && p.claims.length === factLines) seen.hashtagsDropped = true;
      if (p.claims.length < factLines) seen.factsDropped = true;
    }
    // The sweep passes through each stage, so the order above is really tested.
    expect(seen).toEqual({ optionalDropped: true, hashtagsDropped: true, factsDropped: true });
  });

  it("stays within the schema's bounds with seventy facts or many long ones", () => {
    const many = Array.from({ length: 70 }, (_, i) =>
      fact(300 + i, { subject: "Dish", attribute: "other", valueText: `Plate number ${i + 1}` }),
    );
    const long = Array.from({ length: 20 }, (_, i) =>
      fact(400 + i, { subject: "Dish", attribute: "feature", valueText: `${"Slow-cooked seasonal vegetables ".repeat(12)}no ${i + 1}` }),
    );
    for (const facts of [many, long]) {
      const draft = mockDraftCampaign(input({ facts }));
      // At most 60 claims, a caption of at most 5000 and a slide body of at most 1000.
      expect(() => CampaignDraft.parse(draft)).not.toThrow();
      for (const p of draft.posts) expectNumbersCited(p, facts);
    }
    expect(post(mockDraftCampaign(input({ facts: many })), "facebook").claims).toHaveLength(60);
    expect(post(mockDraftCampaign(input({ facts: long })), "facebook").caption.length).toBeGreaterThan(4000);
  });

  it("counts graphemes for Bluesky and code units elsewhere", () => {
    // 130 graphemes but 260 code units: room on a 300-grapheme Bluesky, not in 300 code units.
    const party = "🎉".repeat(130);
    const emoji = { facts: [], missing: [], campaign: { keyMessage: party } };
    const tight = (graphemes: boolean) => ({ ...LIMITS, bluesky: { ...LIMITS.bluesky, graphemes } });
    const byGraphemes = post(mockDraftCampaign(input({ ...emoji, limits: tight(true) })), "bluesky");
    expect(byGraphemes.caption).toContain(party);
    expect(counted(byGraphemes, { ...LIMITS.bluesky, graphemes: false })).toBeGreaterThan(300);
    const byCodeUnits = post(mockDraftCampaign(input({ ...emoji, limits: tight(false) })), "bluesky");
    expect(byCodeUnits.caption).not.toContain(party);
    expect(counted(byCodeUnits, { ...LIMITS.bluesky, graphemes: false })).toBeLessThanOrEqual(300);
  });
});

describe("mockDraftCampaign: carousel and visuals", () => {
  it("writes a three-slide carousel for a channel that takes one when there are two or more facts", () => {
    const draft = mockDraftCampaign(input());
    for (const channel of ["instagram", "facebook"] as const) {
      const p = post(draft, channel);
      expect(p.format).toBe("carousel");
      expect(p.templateKey).toBe("carousel");
      expect(p.slides!.length).toBe(3);
      expect(p.slides!.map((slide) => slide.headline)).toEqual(["Spring Sale", "The details", "Book now"]);
      expect(p.slides![1]!.body).toContain("Spring menu: ₩39,000.");
      expect(p.slides![1]!.body).toContain(placeholder("terms"));
      expectNumbersCited(p, [WON, DISCOUNT, END, PHONE]);
    }
  });

  it("writes a single post when there is only one fact or the channel takes no carousel", () => {
    const one = mockDraftCampaign(input({ facts: [WON] }));
    expect(one.posts.every((p) => p.format === "single" && p.slides === undefined)).toBe(true);
    const many = mockDraftCampaign(input());
    for (const channel of ["bluesky", "linkedin"] as const) {
      expect(post(many, channel).format).toBe("single");
      expect(post(many, channel).slides).toBeUndefined();
    }
  });

  it("writes a single post when the channel cannot take three images", () => {
    const limits = {
      ...LIMITS,
      instagram: { ...LIMITS.instagram, carousel: { min: 4, max: 10 } },
      facebook: { ...LIMITS.facebook, carousel: { min: 1, max: 2 } },
    };
    const draft = mockDraftCampaign(input({ limits }));
    expect(post(draft, "instagram").format).toBe("single");
    expect(post(draft, "facebook").format).toBe("single");
  });

  it("keeps on the details slide a fact the caption dropped, and cites it", () => {
    const limits = { ...LIMITS, instagram: { ...LIMITS.instagram, maxLength: 120 } };
    const p = post(mockDraftCampaign(input({ limits })), "instagram");
    expect(p.caption).not.toContain("02-123-4567");
    expect(p.slides![1]!.body).toContain("02-123-4567");
    expect(p.claims.some((claim) => claim.factId === PHONE.id)).toBe(true);
    expect(counted(p, limits.instagram)).toBeLessThanOrEqual(120);
  });

  it("picks the asset whose description shares a word with the campaign, else the first, else none", () => {
    expect(post(mockDraftCampaign(input({ facts: [WON] })), "linkedin").assetId).toBe(id(102));
    const noMatch = input({ facts: [WON], assets: [{ id: id(103), description: null }, { id: id(104), description: "A dog" }] });
    expect(post(mockDraftCampaign(noMatch), "linkedin").assetId).toBe(id(103));
    const none = post(mockDraftCampaign(input({ facts: [WON], assets: [] })), "linkedin");
    expect(none.assetId).toBeNull();
  });

  it("picks the template from the format and whether there is a picture", () => {
    expect(post(mockDraftCampaign(input({ facts: [WON] })), "linkedin").templateKey).toBe("photo-overlay");
    expect(post(mockDraftCampaign(input({ facts: [WON], assets: [] })), "linkedin").templateKey).toBe("announcement");
  });
});

describe("mockDraftCampaign: determinism", () => {
  it("gives the same output for the same input and leaves the input as it was", () => {
    const given = input({ language: "ko" });
    const copy = structuredClone(given);
    expect(mockDraftCampaign(given)).toEqual(mockDraftCampaign(copy));
    expect(given).toEqual(copy);
  });
});

describe("mockTranscreate", () => {
  const english = mockDraftCampaign(input({ missing: ["promo_start_date"] }));
  const korean = mockTranscreate({ ...input({ language: "ko", missing: ["promo_start_date"] }), brief: english.brief });

  it("passes the Transcreation schema with one Korean post per channel", () => {
    expect(() => Transcreation.parse(korean)).not.toThrow();
    expect(korean.posts.map((p) => p.channel)).toEqual(english.posts.map((p) => p.channel));
    expect(korean.posts.every((p) => p.language === "ko")).toBe(true);
  });

  it("writes Korean natively rather than copying the English", () => {
    for (const p of korean.posts) {
      const original = post(english, p.channel);
      expect(p.caption).not.toBe(original.caption);
      expect(p.caption).toMatch(/[가-힣]/);
      expect(p.caption).toContain("39,000원");
      expect(p.caption).not.toMatch(/Offer ends|Book now/);
    }
  });

  it("cites the same facts and keeps the placeholders", () => {
    for (const p of korean.posts) {
      expect(p.claims.map((claim) => claim.factId).sort()).toEqual(post(english, p.channel).claims.map((claim) => claim.factId).sort());
      expect(placeholdersIn(p.caption)).toEqual(["promo_start_date"]);
      expectNumbersCited(p, input().facts);
    }
  });
});

describe("mockRewrite", () => {
  const draft = mockDraftCampaign(input());
  const rewrite = (channel: Channel, instruction: string, overrides: Overrides = {}) => {
    const given = input(overrides);
    const original = post(mockDraftCampaign(given), channel);
    return { original, rewritten: Rewrite.parse(mockRewrite({ ...given, post: original, instruction })).post };
  };

  /** Each fact the original cites is still cited and written, and each placeholder is kept. */
  function expectKept(original: PostDraft, rewritten: PostDraft) {
    const facts = input().facts;
    for (const claim of original.claims) {
      const cited = facts.find((f) => f.id === claim.factId)!;
      expect(rewritten.claims.some((c) => c.factId === cited.id)).toBe(true);
      expect(copyOf(rewritten)).toContain(rendered(cited, rewritten.language));
    }
    expect(placeholdersIn(rewritten.caption)).toEqual(placeholdersIn(original.caption));
    expectNumbersCited(rewritten, facts);
  }

  it("makes a post clearly shorter, within limits, keeping its facts and placeholders", () => {
    const { original, rewritten } = rewrite("linkedin", "Make it shorter");
    expect(rewritten.caption.length).toBeLessThan(original.caption.length * 0.7);
    expect(counted(rewritten, LIMITS.linkedin)).toBeLessThanOrEqual(LIMITS.linkedin.maxLength);
    expectKept(original, rewritten);
  });

  it("shortens even a Bluesky post that had already lost its introduction", () => {
    const limits = { ...LIMITS, bluesky: { ...LIMITS.bluesky, maxLength: 200 } };
    const { original, rewritten } = rewrite("bluesky", "shorter please", { limits });
    expect(original.caption).not.toMatch(/don't miss out|Fresh seasonal/);
    expect(original.claims).toHaveLength(4);
    expect(rewritten.caption.length).toBeLessThan(original.caption.length);
    expect(counted(rewritten, limits.bluesky)).toBeLessThanOrEqual(200);
    expectKept(original, rewritten);
  });

  it("keeps every cited fact when formal wording would not fit a tight channel", () => {
    for (let maxLength = 120; maxLength <= 420; maxLength += 5) {
      const limits = { ...LIMITS, linkedin: { ...LIMITS.linkedin, maxLength } };
      const { original, rewritten } = rewrite("linkedin", "more formal", { limits });
      expect(counted(rewritten, limits.linkedin), `over the limit at ${maxLength}`).toBeLessThanOrEqual(maxLength);
      expect(rewritten.claims.map((claim) => claim.factId), `a fact lost at ${maxLength}`).toEqual(
        original.claims.map((claim) => claim.factId),
      );
      expect(rewritten.cta).toBe("Reserve your place");
    }
  });

  it("shortens Korean when asked 짧게", () => {
    const { original, rewritten } = rewrite("instagram", "더 짧게 써 주세요", { language: "ko" });
    expect(rewritten.caption.length).toBeLessThan(original.caption.length * 0.7);
    expect(rewritten.caption).toContain("39,000원");
    expect(rewritten.caption).toContain("2027년 3월 31일까지");
    expectKept(original, rewritten);
  });

  it("makes English formal, keeping its facts", () => {
    const { original, rewritten } = rewrite("linkedin", "More formal, please");
    expect(rewritten.caption).toContain("We are pleased to announce Spring Sale.");
    expect(rewritten.caption).toContain("The offer is valid until March 31, 2027.");
    expect(rewritten.caption).not.toContain("don't miss out");
    expect(rewritten.cta).toBe("Reserve your place");
    expectKept(original, rewritten);
  });

  it("makes Korean formal when asked 격식, with no 해요체 endings", () => {
    const { original, rewritten } = rewrite("linkedin", "격식 있게", { language: "ko" });
    expect(rewritten.caption).toContain("행사를 안내해 드립니다.");
    expect(rewritten.caption).toContain("2027년 3월 31일까지 진행됩니다.");
    for (const line of rewritten.caption.split("\n")) expect(line).not.toMatch(/요[.!]?$/);
    expectKept(original, rewritten);
  });

  it("does not read 'informal' or 'less formal' as a request for formal", () => {
    for (const instruction of ["make it informal", "less formal"]) {
      expect(rewrite("linkedin", instruction).rewritten.caption).toContain("don't miss out");
    }
  });

  it("applies both styles to 'shorter, more formal'", () => {
    const { original, rewritten } = rewrite("linkedin", "shorter, more formal");
    expect(rewritten.caption.length).toBeLessThan(original.caption.length);
    expect(rewritten.cta).toBe("Reserve your place");
    expectKept(original, rewritten);
  });

  it("keeps the channel, language, link, picture and template", () => {
    const original = { ...post(draft, "linkedin"), templateKey: "quote" };
    const rewritten = mockRewrite({ ...input(), post: original, instruction: "shorter" }).post;
    expect(rewritten).toMatchObject({
      channel: "linkedin",
      language: "en",
      link: original.link,
      assetId: original.assetId,
      templateKey: "quote",
    });
  });

  it("writes only the facts the post cites, and keeps a placeholder the post holds", () => {
    const original: PostDraft = {
      ...post(draft, "linkedin"),
      caption: `Spring menu: ₩39,000.\nOffer ends ${placeholder("promo_end_date")}.`,
      claims: [{ text: "Spring menu: ₩39,000.", factId: WON.id }],
    };
    const rewritten = mockRewrite({ ...input({ missing: [] }), post: original, instruction: "formal" }).post;
    expect(rewritten.claims.map((claim) => claim.factId)).toEqual([WON.id]);
    expect(rewritten.caption).not.toContain("20%");
    expect(placeholdersIn(rewritten.caption)).toEqual(["promo_end_date"]);
  });

  it("gives the same output for the same input", () => {
    const given = { ...input(), post: post(draft, "instagram"), instruction: "shorter" };
    expect(mockRewrite(given)).toEqual(mockRewrite(structuredClone(given)));
  });
});
