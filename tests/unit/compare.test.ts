import { describe, expect, it } from "vitest";
import { mockDraftCampaign, mockRewrite, type DraftInput } from "@/lib/ai/mock-campaign";
import { factForms, formalityOf, measurePost, type ComparedPost } from "@/lib/campaigns/compare";
import { CHANNELS, type FactValue } from "@/lib/campaigns/model";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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
const PRICE = fact(3, { subject: "Pro plan", attribute: "price", valueText: "€49", valueNumber: 49, currency: "EUR" });

const input = (language: string): DraftInput => ({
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
  facts: [PRICE, DISCOUNT, END],
  missing: ["terms"],
  assets: [],
  sourceIds: [],
  limits: CHANNEL_LIMITS,
});
const postsIn = (language: string): ComparedPost[] =>
  mockDraftCampaign(input(language)).posts.map((post) => ({ ...post, link: post.link ?? null }));

describe("the same fact in each language", () => {
  it("shows the value as each language wrote it", () => {
    const languages = ["en", "es", "ja", "zh-Hans", "hi"];
    const rows = factForms([PRICE, DISCOUNT, END], languages.flatMap(postsIn), languages);
    const row = (fact: FactValue) => rows.find((r) => r.fact.id === fact.id)!.forms;
    expect(row(DISCOUNT)).toEqual({ en: "20%", es: "20 %", ja: "20%", "zh-Hans": "8折", hi: "20%" });
    expect(row(END)).toEqual({ en: "March 31, 2027", es: "31 de marzo de 2027", ja: "2027年3月31日", "zh-Hans": "2027年3月31日", hi: "31 मार्च 2027" });
    expect(row(PRICE)).toEqual({ en: "€49", es: "49 €", ja: "€49", "zh-Hans": "€49", hi: "€49" });
  });

  it("leaves out facts no post cites, and a language whose posts do not state it", () => {
    const unused = fact(9, { attribute: "contact", valueText: "02-123-4567" });
    expect(factForms([unused], postsIn("en"), ["en"])).toEqual([]);
    const rows = factForms([DISCOUNT], postsIn("en"), ["en", "ko"]);
    expect(rows[0]!.forms).toEqual({ en: "20%", ko: null });
  });
});

describe("measures", () => {
  it("counts length against the channel's limit, sentences, emoji and hashtags", () => {
    const post: ComparedPost = {
      language: "en",
      channel: "bluesky",
      caption: "Spring is here 🌸. Save 20% this week! Book now.",
      hashtags: ["spring", "sale"],
      link: "https://example.test",
      claims: [],
    };
    expect(measurePost(post, CHANNEL_LIMITS.bluesky)).toMatchObject({ max: 300, sentences: 3, emoji: 1, hashtags: 2 });
    expect(measurePost(post, CHANNEL_LIMITS.bluesky).length).toBeGreaterThan(post.caption.length);
  });

  it("counts emoji as a reader sees them", () => {
    const emoji = (caption: string) =>
      measurePost({ language: "en", channel: "instagram", hashtags: [], link: null, claims: [], caption }, CHANNEL_LIMITS.instagram).emoji;
    expect(emoji("Acme™ spring sale. Brand® ©2027")).toBe(0);
    expect(emoji("Family day 👨‍👩‍👧‍👦 at the studio 👩🏽‍💻")).toBe(2);
    expect(emoji("Tokyo 🇯🇵 opening 1️⃣ day only ☀️")).toBe(3);
  });

  it("counts Japanese, Chinese and Hindi sentences by their own full stops", () => {
    const base = { channel: "instagram" as const, hashtags: [], link: null, claims: [] };
    expect(measurePost({ ...base, language: "ja", caption: "春のセールです。ご予約はこちら。" }, CHANNEL_LIMITS.instagram).sentences).toBe(2);
    expect(measurePost({ ...base, language: "zh-Hans", caption: "春季特惠！欢迎到店。" }, CHANNEL_LIMITS.instagram).sentences).toBe(2);
    expect(measurePost({ ...base, language: "hi", caption: "वसंत ऑफ़र। अभी बुक करें।" }, CHANNEL_LIMITS.instagram).sentences).toBe(2);
  });
});

describe("the register", () => {
  it.each([
    ["ja", "2027年3月31日までです。", "polite"],
    ["ja", "ご来店を心よりお待ちしております。", "formal"],
    ["ko", "2027년 3월 31일까지 진행돼요!", "polite"],
    ["ko", "2027년 3월 31일까지 진행됩니다.", "formal"],
    ["es", "¡Reserva ahora! Te esperamos.", "casual"],
    ["es", "Reserve su plaza. Le esperamos.", "formal"],
    ["zh-Hans", "恭候您的光临。", "formal"],
    ["zh-Hans", "立即预约！", "neutral"],
    ["hi", "आज ही पंजीकरण करें।", "polite"],
    ["hi", "कृपया हमसे संपर्क करें।", "formal"],
    ["hi", "मौका न चूकें! और जानें।", "polite"],
    ["hi", "1 करोड़ ग्राहकों का भरोसा। 20% की छूट।", "neutral"],
    ["hi", "आपूर्ति जारी है।", "neutral"],
    ["hi", "आपको 20% की छूट मिलेगी।", "polite"],
    ["ko", "봄 세일 시작해요🌸 지금 예약하세요~", "polite"],
    ["ko", "감사합니다, 고객님", "formal"],
    ["es", "20 % de descuento en su primera compra.", "neutral"],
    ["es", "Su reserva incluye un café de bienvenida.", "neutral"],
    ["en", "Don't miss out!", "casual"],
    ["en", "We are pleased to announce the sale.", "formal"],
    ["en", "The sale ends in March.", "neutral"],
  ] as const)("%s %s is %s", (language, text, level) => {
    expect(formalityOf(text, language).level).toBe(level);
  });

  it("names the words it read the register from", () => {
    expect(formalityOf("ご予約を承っております。", "ja").signals).toEqual(["承って", "おります"]);
  });

  it("matches what the offline writer meant in a formal rewrite", () => {
    for (const language of ["ja", "es", "zh-Hans", "hi", "ko"]) {
      const post = mockDraftCampaign(input(language)).posts.find((p) => p.channel === "linkedin")!;
      const formal = mockRewrite({ ...input(language), post, instruction: "more formal" }).post;
      expect([language, formalityOf(formal.caption, language).level]).toEqual([language, "formal"]);
    }
  });
});
