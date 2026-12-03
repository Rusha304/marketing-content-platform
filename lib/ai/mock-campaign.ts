import { contentTypeHook } from "@/lib/ai/content-types";
import type { CampaignDraft, PostDraft, Rewrite, Transcreation } from "@/lib/ai/schemas";
import {
  canonicalLanguage,
  defaultTemplate,
  type Channel,
  type DesiredAction,
  type FactAttributeName,
  type FactValue,
  type Objective,
  type PostFormat,
} from "@/lib/campaigns/model";
import type { ContentType, Tone } from "@/lib/analytics/taxonomy";
import { requirements } from "@/lib/facts/checklist";
import { placeholder, placeholdersIn, valueKind, type ChecklistField } from "@/lib/facts/placeholders";

/**
 * The offline campaign writer used when AI_MOCK=1, so drafting, transcreation
 * and single-post rewrites work with no AI keys. It keeps the rules the prompts
 * give a model: every price, date, discount, number or contact comes from a
 * fact and is cited in the claims; a missing detail becomes a placeholder
 * token; each post fits its channel. It is rule-based and deterministic.
 *
 * Copy is written natively in English and Korean. Any other language gets
 * English text under the requested tag, with amounts and dates still formatted
 * for that tag, so the rest of the product can be tried end to end.
 */

export interface ChannelLimits {
  /** Maximum length of the caption plus a space-separated hashtag line and the link, as the channel counts it. */
  maxLength: number;
  /** Bluesky counts graphemes; the others count UTF-16 code units. */
  graphemes: boolean;
  maxHashtags: number;
  /** Image count for a carousel, or null when the channel takes no carousel. */
  carousel: { min: number; max: number } | null;
}

export interface DraftInput {
  campaign: {
    name: string;
    audience: string;
    objective: Objective;
    objectiveDetails: string | null;
    desiredAction: DesiredAction;
    targetUrl: string | null;
    keyMessage: string | null;
    channels: Channel[];
    contentType?: ContentType | null;
    tone?: Tone | null;
  };
  /** BCP 47 tag of the language to write in. */
  language: string;
  facts: FactValue[];
  /** Required details nobody has supplied: write {{confirm:<field>}} where each belongs. */
  missing: ChecklistField[];
  assets: { id: string; description: string | null }[];
  sourceIds: string[];
  limits: Record<Channel, ChannelLimits>;
}

// Bounds of the output schemas in lib/ai/schemas.ts: a draft outside them is invalid.
const CAPTION_MAX = 5000;
const CLAIM_MAX = 500;
const CLAIMS_MAX = 60;
const HASHTAGS_MAX = 30;
const HASHTAG_LENGTH_MAX = 100;
const HEADLINE_MAX = 300;
const SLIDE_HEADLINE_MAX = 200;
const SLIDE_BODY_MAX = 1000;
const BRIEF_FIELD_MAX = 1000;
const BRIEF_CTA_MAX = 500;
const SOURCES_MAX = 100;

/** A carousel is always a cover, the details and a call to action. */
const CAROUSEL_SLIDES = 3;

/**
 * When a caption is too long, lower ranks go first. The introduction is
 * optional; a detail the checklist asks for outranks the call to action; a
 * placeholder is never dropped.
 */
const HOOK_RANK = 10;
const KEY_MESSAGE_RANK = 20;
const CTA_RANK = 55;
const REQUIRED_BONUS = 25;
const FACT_RANK: Record<FactAttributeName, number> = {
  price: 80,
  discount: 80,
  promo_end_date: 70,
  promo_start_date: 70,
  location: 45,
  hours: 45,
  contact: 45,
  feature: 40,
  terms: 35,
  other: 30,
};

/** The order details are written in. A missing detail's placeholder takes its place. */
const SLOTS: FactAttributeName[] = [
  "price",
  "discount",
  "promo_start_date",
  "promo_end_date",
  "feature",
  "location",
  "hours",
  "other",
  "contact",
  "terms",
];

/** Words too common to make a hashtag or to match an asset by. */
const STOPWORDS = new Set([
  "a", "an", "and", "are", "at", "be", "by", "for", "from", "in", "is", "it", "its",
  "of", "on", "or", "our", "the", "this", "that", "to", "us", "we", "with", "you", "your",
]);

const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

interface Style {
  formal: boolean;
  /** Compact wording, with no introduction and no closing call-to-action sentence. */
  short: boolean;
}

const PLAIN: Style = { formal: false, short: false };

/** Everything that changes with the language of the copy. */
interface Words {
  objective: Record<Objective, string>;
  /** The headline when the campaign name has no usable words. */
  headline: Record<Objective, string>;
  hook(objective: Objective, name: string, formal: boolean): string;
  cta(action: DesiredAction, formal: boolean): string;
  ctaLine(cta: string, formal: boolean): string;
  /** The call to action with the missing link where the link would go. */
  ctaAt(cta: string, link: string, formal: boolean): string;
  keyMessage(text: string): string;
  /**
   * One detail. `value` is a formatted fact value or a placeholder token, and
   * `amount` says it is a sum or a percentage, so "off" or "할인" reads right.
   */
  line(slot: FactAttributeName, value: string, subject: string | null, amount: boolean, objective: Objective, style: Style): string;
  details: string;
  reason: Record<ChecklistField, string>;
}

const EN_CTA: Record<DesiredAction, string> = {
  buy: "Shop now",
  book: "Book now",
  quote: "Get a quote",
  visit: "Come visit us",
  contact: "Get in touch",
  learn_more: "Learn more",
  sign_up: "Sign up today",
};

const EN_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "Order today",
  book: "Reserve your place",
  quote: "Request a quote",
  visit: "We look forward to your visit",
  contact: "Please get in touch",
  learn_more: "Find out more",
  sign_up: "Register today",
};

const EN: Words = {
  objective: { promotion: "Promotion", launch: "Product launch", event: "Event", awareness: "Brand awareness" },
  headline: { promotion: "A special offer", launch: "Something new", event: "You're invited", awareness: "Get to know us" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `We are pleased to announce ${name}.`,
        launch: `We are pleased to introduce ${name}.`,
        event: `You are cordially invited to ${name}.`,
        awareness: `We would like to introduce ${name}.`,
      }[objective];
    }
    return {
      promotion: `${name}: don't miss out!`,
      launch: `Introducing ${name}.`,
      event: `You're invited to ${name}!`,
      awareness: `Meet ${name}.`,
    }[objective];
  },
  cta: (action, formal) => (formal ? EN_CTA_FORMAL : EN_CTA)[action],
  ctaLine: (cta, formal) => `${cta}${formal ? "." : "!"}`,
  // No full stop after a link: it would read as part of the address.
  ctaAt: (cta, link) => `${cta} at ${link}`,
  keyMessage: (text) => sentence(text),
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return sentence(subject ? `${subject}${short ? "" : ":"} ${value}` : `Price: ${value}`);
      case "discount":
        if (!amount) return sentence(subject ? `${subject}: ${value}` : `Discount: ${value}`);
        if (formal && !short) return sentence(subject ? `${subject}: a ${value} discount` : `A ${value} discount applies`);
        return sentence(subject ? `${subject}: ${value} off` : `Save ${value}`);
      case "promo_start_date":
        if (short) return sentence(`From ${value}`);
        if (event) return sentence(formal ? `The event takes place on ${value}` : `Join us on ${value}`);
        return sentence(formal ? `The offer begins on ${value}` : `Starts ${value}`);
      case "promo_end_date":
        if (short) return sentence(`Until ${value}`);
        if (event) return sentence(formal ? `The event runs until ${value}` : `Runs until ${value}`);
        return sentence(formal ? `The offer is valid until ${value}` : `Offer ends ${value}`);
      case "feature":
        return sentence(subject ? `${subject}: ${value}` : short ? value : `${formal ? "Highlights" : "What's new"}: ${value}`);
      case "location":
        return sentence(short ? `At ${value}` : formal ? `Location: ${value}` : event ? `Where: ${value}` : `Find us at ${value}`);
      case "hours":
        return sentence(`${short ? "Hours" : "Opening hours"}: ${value}`);
      case "contact":
        // No full stop: it would run into an email address or a phone number.
        return short ? value : `${formal ? "Enquiries" : "Contact"}: ${value}`;
      case "terms":
        return sentence(`${short ? "T&Cs" : formal ? "Terms and conditions" : "Terms"}: ${value}`);
      case "other":
        return sentence(subject ? `${subject}: ${value}` : value);
    }
  },
  details: "The details",
  reason: {
    price: "No source gives a price or a discount.",
    discount: "No source gives the discount.",
    promo_start_date: "No source gives the start date.",
    promo_end_date: "No source gives the end date.",
    feature: "No source describes what is new.",
    terms: "No source gives the terms of the offer.",
    contact: "No source gives a way to get in touch, and the campaign has no link.",
    location: "No source gives the location.",
    hours: "No source gives the opening hours.",
    link: "The campaign has no link for people to follow.",
  },
};

const KO_CTA: Record<DesiredAction, string> = {
  buy: "지금 구매하세요",
  book: "지금 예약하세요",
  quote: "견적을 문의하세요",
  visit: "지금 방문해 보세요",
  contact: "지금 문의하세요",
  learn_more: "자세히 알아보세요",
  sign_up: "지금 가입하세요",
};

// 합니다체 rather than 해요체: the register of formal notices.
const KO_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "지금 구매하실 수 있습니다",
  book: "예약을 부탁드립니다",
  quote: "견적 문의를 부탁드립니다",
  visit: "방문을 부탁드립니다",
  contact: "문의를 부탁드립니다",
  learn_more: "자세한 내용을 확인해 주십시오",
  sign_up: "지금 가입하실 수 있습니다",
};

// Templates put a fixed noun or a comma after the name, so no particle has to
// agree with a name that may be in any script.
const KO: Words = {
  objective: { promotion: "프로모션", launch: "신제품 출시", event: "이벤트", awareness: "브랜드 인지도 향상" },
  headline: { promotion: "특별한 혜택", launch: "새로운 소식", event: "초대합니다", awareness: "저희를 소개합니다" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `${name} 행사를 안내해 드립니다.`,
        launch: `${name} 출시 소식을 알려 드립니다.`,
        event: `${name}에 여러분을 정중히 초대합니다.`,
        awareness: `${name} 소식을 전해 드립니다.`,
      }[objective];
    }
    return {
      promotion: `${name}, 놓치지 마세요!`,
      launch: `새롭게 선보이는 ${name}!`,
      event: `${name}에 놀러 오세요!`,
      awareness: `${name}, 지금 만나보세요!`,
    }[objective];
  },
  cta: (action, formal) => (formal ? KO_CTA_FORMAL : KO_CTA)[action],
  ctaLine: (cta, formal) => `${cta}${formal ? "." : "!"}`,
  ctaAt: (cta, link, formal) => `${link}에서 ${cta}${formal ? "." : "!"}`,
  keyMessage: (text) => text,
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return subject ? `${subject} ${value}` : `가격: ${value}`;
      case "discount":
        if (!amount) return subject ? `${subject}: ${value}` : `할인: ${value}`;
        return subject ? `${subject} ${value} 할인` : `${value} 할인`;
      case "promo_start_date":
        if (short) return `${value}부터`;
        if (event) return formal ? `일시: ${value}` : `${value}에 만나요!`;
        return formal ? `${value}부터 시작됩니다.` : `${value}부터 시작해요!`;
      case "promo_end_date":
        if (short) return `${value}까지`;
        return formal ? `${value}까지 진행됩니다.` : `${value}까지 진행돼요!`;
      case "feature":
        return subject ? `${subject}: ${value}` : short ? value : `주요 특징: ${value}`;
      case "location":
        return `${event ? "장소" : "위치"}: ${value}`;
      case "hours":
        return `${short ? "시간" : "운영 시간"}: ${value}`;
      case "contact":
        return short ? value : `문의: ${value}`;
      case "terms":
        return `유의사항: ${value}`;
      case "other":
        return subject ? `${subject}: ${value}` : value;
    }
  },
  details: "한눈에 보기",
  reason: {
    price: "자료에 가격이나 할인 정보가 없습니다.",
    discount: "자료에 할인 정보가 없습니다.",
    promo_start_date: "자료에 시작일이 없습니다.",
    promo_end_date: "자료에 종료일이 없습니다.",
    feature: "자료에 새로운 점에 대한 설명이 없습니다.",
    terms: "자료에 이용 조건이 없습니다.",
    contact: "자료에 연락처가 없고 캠페인 링크도 없습니다.",
    location: "자료에 위치 정보가 없습니다.",
    hours: "자료에 운영 시간이 없습니다.",
    link: "캠페인에 연결할 링크가 없습니다.",
  },
};

interface Context {
  input: DraftInput;
  words: Words;
  /** Korean copy writes won as "39,000원" rather than "₩39,000". */
  korean: boolean;
  /** The tag amounts and dates are formatted for. */
  locale: string;
  /** The campaign name and key message without numbers: copy states only numbers from facts. */
  name: string | null;
  keyMessage: string | null;
  headline: string;
  /** Fact attributes the checklist asks for, which stay longest in a short caption. */
  required: Set<FactAttributeName>;
}

/** A caption line. Claims quote fact lines whole. */
interface Line {
  text: string;
  kind: "optional" | "fact" | "placeholder" | "cta";
  slot: FactAttributeName | "intro" | "cta";
  rank: number;
  factId: string | null;
}

/** A fact as one line of copy. */
interface FactLine {
  fact: FactValue;
  text: string;
  rank: number;
}

/** What one post is written from. */
interface Plan {
  channel: Channel;
  style: Style;
  facts: FactValue[];
  missing: ChecklistField[];
  hashtags: string[];
  link: string | null;
  assetId: string | null;
  /** A rewrite keeps the template the post had, unless its format changes. */
  previous?: { format: PostFormat; templateKey: string };
}

export function mockDraftCampaign(input: DraftInput): CampaignDraft {
  const context = contextFor(input);
  return {
    brief: briefFor(context),
    posts: draftPosts(context),
    missing: unique(input.missing).map((field) => ({ field, reason: context.words.reason[field] })),
  };
}

/**
 * The same campaign written afresh in input.language, from the facts and the
 * form rather than from the first draft, so it is never a word-for-word copy.
 * The brief is in the first language and only guides a model; the offline
 * writer has nothing to take from it.
 */
export function mockTranscreate(input: DraftInput & { brief: CampaignDraft["brief"] }): Transcreation {
  return { posts: draftPosts(contextFor(input)) };
}

/**
 * One post written again to an instruction. "short"/"짧게" gives compact wording
 * with no introduction or closing sentence; "formal"/"격식" a formal register.
 * Every fact the post cites and every placeholder it holds is kept. The post
 * is rewritten from those facts, so wording a person typed into it is not.
 */
export function mockRewrite(input: DraftInput & { post: PostDraft; instruction: string }): Rewrite {
  const { post } = input;
  const context = contextFor(input);
  const cited = new Set(post.claims.map((claim) => claim.factId));
  const texts = [post.headline, post.caption, post.cta, ...(post.slides ?? []).flatMap((slide) => [slide.headline, slide.body ?? ""])];
  const plan: Plan = {
    channel: post.channel,
    style: styleFor(input.instruction),
    facts: input.facts.filter((fact) => cited.has(fact.id)),
    missing: unique([...texts.flatMap(placeholdersIn), ...input.missing]),
    hashtags: distinctHashtags(post.hashtags),
    link: post.link || null,
    assetId: post.assetId,
    previous: { format: post.format, templateKey: post.templateKey },
  };
  // Formal wording is longer, and on a tight channel it could push out a fact
  // the post cites. Compact wording is never longer than the first draft's, so
  // the first of these that keeps the most cited facts is used.
  const versions = [plan.style, { ...plan.style, short: true }, { formal: false, short: true }].map((style) =>
    writePost(context, { ...plan, style }),
  );
  const kept = (version: PostDraft) => version.claims.filter((claim) => cited.has(claim.factId)).length;
  const most = Math.max(...versions.map(kept));
  return { post: versions.find((version) => kept(version) === most)! };
}

/** The length a channel counts: the caption, a space, the hashtags and the link. */
export function postLength(post: Pick<PostDraft, "caption" | "hashtags" | "link">, graphemes: boolean): number {
  const text = `${post.caption} ${post.hashtags.map((tag) => `#${tag}`).join(" ")}${post.link ? ` ${post.link}` : ""}`;
  return graphemes ? Array.from(GRAPHEMES.segment(text)).length : text.length;
}

function contextFor(input: DraftInput): Context {
  const { campaign } = input;
  const korean = input.language.trim().toLowerCase().split(/[-_]/)[0] === "ko";
  const words = korean ? KO : EN;
  const name = withoutNumbers(campaign.name);
  const required = new Set<FactAttributeName>();
  for (const requirement of requirements(campaign.objective, campaign.desiredAction)) {
    for (const option of requirement.anyOf) if (option !== "target_link") required.add(option);
  }
  return {
    input,
    words,
    korean,
    locale: localeFor(input.language),
    name,
    keyMessage: withoutNumbers(campaign.keyMessage),
    headline: name ? clip(name, HEADLINE_MAX) : words.headline[campaign.objective],
    required,
  };
}

/** A tag Intl knows. An unknown one would fall back to the machine's locale, which differs between machines. */
function localeFor(language: string): string {
  const tag = canonicalLanguage(language);
  const known =
    tag !== null &&
    Intl.NumberFormat.supportedLocalesOf(tag).length > 0 &&
    Intl.DateTimeFormat.supportedLocalesOf(tag).length > 0;
  return known ? tag : "en";
}

function briefFor(context: Context): CampaignDraft["brief"] {
  const { campaign, sourceIds } = context.input;
  const { words } = context;
  const label = words.objective[campaign.objective];
  const details = clean(campaign.objectiveDetails ?? "");
  const cta = words.cta(campaign.desiredAction, false);
  const link = linkOf(campaign.targetUrl);
  const withLink = link ? `${cta}: ${link}` : cta;
  return {
    audience: clip(clean(campaign.audience), BRIEF_FIELD_MAX),
    objective: clip(details ? `${label}: ${details}` : label, BRIEF_FIELD_MAX),
    mainMessage: clip(
      clean(campaign.keyMessage ?? "") ||
        (context.name ? words.hook(campaign.objective, context.name, false) : context.headline),
      BRIEF_FIELD_MAX,
    ),
    callToAction: withLink.length <= BRIEF_CTA_MAX ? withLink : cta,
    sourcesUsed: sourceIds.slice(0, SOURCES_MAX),
  };
}

function draftPosts(context: Context): PostDraft[] {
  const { input } = context;
  const { campaign } = input;
  const hashtags = hashtagsFor(campaign.name, input.facts);
  const assetId = pickAsset(input.assets, `${campaign.name} ${campaign.keyMessage ?? ""}`);
  return unique(campaign.channels).map((channel) =>
    writePost(context, {
      channel,
      style: PLAIN,
      facts: input.facts,
      missing: unique(input.missing),
      hashtags,
      link: linkOf(campaign.targetUrl),
      assetId,
    }),
  );
}

function writePost(context: Context, plan: Plan): PostDraft {
  const { words, input } = context;
  const limits = input.limits[plan.channel];
  const cta = words.cta(input.campaign.desiredAction, plan.style.formal);
  const facts = factLines(context, plan.facts, plan.style);
  const lines = buildLines(context, plan.style, facts, plan.missing, cta);
  const fitted = fitCaption(lines, plan.hashtags.slice(0, hashtagCap(limits)), plan.link, limits);

  const carousel = takesCarousel(limits) && plan.facts.length >= 2;
  const format: PostFormat = carousel ? "carousel" : "single";
  // Slides are not part of the counted length, so they may keep a detail the
  // caption had to drop; the claims below cover both.
  const details = carousel ? detailLines(lines) : [];
  const slides = carousel ? slidesFor(context, plan.style, details, lines, cta) : undefined;

  const claims = new Map<string, string>();
  for (const line of [...fitted.lines, ...details]) {
    if (line.factId && !claims.has(line.factId)) claims.set(line.factId, line.text);
  }

  return {
    channel: plan.channel,
    language: input.language,
    format,
    headline: context.headline,
    caption: fitted.lines.map((line) => line.text).join("\n"),
    cta,
    link: plan.link,
    hashtags: fitted.hashtags,
    ...(slides ? { slides } : {}),
    claims: [...claims].map(([factId, text]) => ({ text, factId })),
    templateKey:
      plan.previous?.format === format ? plan.previous.templateKey : defaultTemplate(format, plan.assetId !== null),
    assetId: plan.assetId,
  };
}

/** Each fact as a line, in input order, leaving out repeats and facts too long to quote. */
function factLines(context: Context, facts: FactValue[], style: Style): FactLine[] {
  const lines: FactLine[] = [];
  for (const fact of facts) {
    const { value, amount } = renderValue(fact, context);
    const text = context.words.line(fact.attribute, value, subjectOf(fact), amount, context.input.campaign.objective, style);
    // A claim quotes its whole line and holds at most CLAIM_MAX characters, so
    // a fact too long for that is left out rather than cut.
    if (!value || text.length > CLAIM_MAX) continue;
    if (lines.some((line) => line.fact.id === fact.id || line.text === text)) continue;
    const rank = FACT_RANK[fact.attribute] + (context.required.has(fact.attribute) ? REQUIRED_BONUS : 0);
    lines.push({ fact, text, rank });
  }
  if (lines.length <= CLAIMS_MAX) return lines;
  // One claim per fact line, and a post holds at most CLAIMS_MAX claims.
  const kept = new Set([...lines].sort((a, b) => b.rank - a.rank).slice(0, CLAIMS_MAX));
  return lines.filter((line) => kept.has(line));
}

/** A fact's value as the copy writes it. `amount` is true for a sum or a percentage. */
function renderValue(fact: FactValue, context: Context): { value: string; amount: boolean } {
  const number = fact.valueNumber;
  if ((fact.attribute === "price" || fact.attribute === "discount") && number !== null && Number.isFinite(number)) {
    if (fact.currency) {
      const money = formatMoney(number, fact.currency, context);
      if (money) return { value: money, amount: true };
    } else if (fact.attribute === "discount" && /%|percent|퍼센트/i.test(fact.valueText)) {
      // Only when the source says it is a percentage: "10" alone could be ten dollars off.
      return { value: `${number}%`, amount: true };
    }
  }
  if (fact.valueDate) {
    const date = formatDate(fact.valueDate, context.locale);
    if (date) return { value: date, amount: false };
  }
  return { value: clean(fact.valueText), amount: false };
}

function formatMoney(amount: number, currency: string, context: Context): string | null {
  const maximumFractionDigits = Number.isInteger(amount) ? 0 : 2;
  try {
    if (context.korean && currency === "KRW") {
      return `${new Intl.NumberFormat(context.locale, { maximumFractionDigits }).format(amount)}원`;
    }
    return new Intl.NumberFormat(context.locale, { style: "currency", currency, maximumFractionDigits }).format(amount);
  } catch {
    // An unknown currency code: the fact's own wording is used instead.
    return null;
  }
}

function formatDate(iso: string, locale: string): string | null {
  const date = new Date(`${iso}T00:00:00Z`);
  // The round trip rejects text that is not a real calendar date, such as 2026-02-30.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(date);
}

/**
 * The fact's subject, or null to use wording without one. A subject with a
 * number in it may carry another fact's price or date (extraction takes the
 * words before a value), and copy may state a number only as the value it cites.
 */
function subjectOf(fact: FactValue): string | null {
  const subject = clean(fact.subject);
  return subject && !/\p{N}/u.test(subject) ? subject : null;
}

function buildLines(context: Context, style: Style, facts: FactLine[], missing: ChecklistField[], cta: string): Line[] {
  const { words, input } = context;
  const { objective } = input.campaign;
  const lines: Line[] = [];
  const add = (text: string, kind: Line["kind"], slot: Line["slot"], rank: number, factId: string | null = null) =>
    lines.push({ text, kind, slot, rank, factId });

  if (!style.short) {
    if (context.name) add(contentTypeHook(input.campaign.contentType, input.language, context.name, style.formal) ?? words.hook(objective, context.name, style.formal), "optional", "intro", HOOK_RANK);
    if (context.keyMessage) add(words.keyMessage(context.keyMessage), "optional", "intro", KEY_MESSAGE_RANK);
  }
  for (const slot of SLOTS) {
    for (const fact of facts) {
      if (fact.fact.attribute === slot) add(fact.text, "fact", slot, fact.rank, fact.fact.id);
    }
    if (slot !== "other" && missing.includes(slot)) {
      const amount = valueKind(slot) === "amount" || valueKind(slot) === "percent";
      add(words.line(slot, placeholder(slot), null, amount, objective, style), "placeholder", slot, Infinity);
    }
  }
  if (missing.includes("link")) {
    add(words.ctaAt(cta, placeholder("link"), style.formal), "placeholder", "cta", Infinity);
  } else if (!style.short || lines.length === 0) {
    add(words.ctaLine(cta, style.formal), "cta", "cta", CTA_RANK);
  }
  return lines;
}

/**
 * Shortens a caption to the channel's limit: first the optional sentences,
 * then hashtags, then whole details and the call to action, lowest rank first.
 * Nothing is cut mid-way and a placeholder always stays. If the placeholders
 * alone are too long the post stays over, for the limit check to flag.
 */
function fitCaption(lines: Line[], hashtags: string[], link: string | null, limits: ChannelLimits) {
  let kept = lines;
  const tags = [...hashtags];
  const fits = () => {
    const caption = kept.map((line) => line.text).join("\n");
    return caption.length <= CAPTION_MAX && postLength({ caption, hashtags: tags, link }, limits.graphemes) <= limits.maxLength;
  };
  while (!fits()) {
    const shorter = withoutLowest(kept, ["optional"]);
    if (!shorter) break;
    kept = shorter;
  }
  while (!fits() && tags.length > 0) tags.pop();
  while (!fits()) {
    const shorter = withoutLowest(kept, ["fact", "cta"]);
    if (!shorter) break;
    kept = shorter;
  }
  return { lines: kept, hashtags: tags };
}

/** The lines without the lowest-ranked one of these kinds (the later one on a tie), or null. */
function withoutLowest(lines: Line[], kinds: Line["kind"][]): Line[] | null {
  let lowest = -1;
  lines.forEach((line, i) => {
    if (kinds.includes(line.kind) && (lowest === -1 || line.rank <= lines[lowest]!.rank)) lowest = i;
  });
  // A caption is never empty.
  if (lowest === -1 || lines.length === 1) return null;
  return lines.filter((_, i) => i !== lowest);
}

function takesCarousel(limits: ChannelLimits): boolean {
  // A channel that cannot take exactly three images gets a single post instead.
  return limits.carousel !== null && limits.carousel.min <= CAROUSEL_SLIDES && CAROUSEL_SLIDES <= limits.carousel.max;
}

/** The details and placeholders for the middle slide, within a slide body's length. */
function detailLines(lines: Line[]): Line[] {
  let details = lines.filter((line) => line.slot !== "intro" && line.slot !== "cta");
  while (details.map((line) => line.text).join("\n").length > SLIDE_BODY_MAX) {
    const shorter = withoutLowest(details, ["fact"]);
    if (!shorter) break;
    details = shorter;
  }
  return details;
}

function slidesFor(context: Context, style: Style, details: Line[], lines: Line[], cta: string): PostDraft["slides"] {
  const { words, input } = context;
  const cover = context.keyMessage
    ? words.keyMessage(context.keyMessage)
    : context.name
      ? words.hook(input.campaign.objective, context.name, style.formal)
      : null;
  const closing = lines.find((line) => line.slot === "cta" && line.kind === "placeholder");
  return [
    { headline: clip(context.headline, SLIDE_HEADLINE_MAX), ...(cover ? { body: clip(cover, SLIDE_BODY_MAX) } : {}) },
    { headline: words.details, body: details.map((line) => line.text).join("\n") },
    { headline: clip(cta, SLIDE_HEADLINE_MAX), ...(closing ? { body: closing.text } : {}) },
  ];
}

function hashtagCap(limits: ChannelLimits): number {
  return Math.max(0, Math.min(limits.maxHashtags, HASHTAGS_MAX));
}

/** One hashtag per word of the campaign name and the fact subjects. */
function hashtagsFor(name: string, facts: FactValue[]): string[] {
  return distinctHashtags([name, ...facts.map((fact) => fact.subject)].flatMap((text) => text.split(/\s+/)));
}

/**
 * Letters only, so a hashtag never carries a number or a year, and each once
 * whatever its case.
 */
function distinctHashtags(words: string[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const word of words) {
    const tag = word.normalize("NFC").replace(/\P{L}/gu, "");
    const key = tag.toLowerCase();
    // One letter is a whole word in Korean ("봄"), so there is no minimum length.
    if (!tag || tag.length > HASHTAG_LENGTH_MAX || STOPWORDS.has(key) || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

/** The first asset whose description shares a word with the text, else the first asset. */
function pickAsset(assets: DraftInput["assets"], text: string): string | null {
  const wanted = new Set(wordsOf(text));
  const match = assets.find((asset) => wordsOf(asset.description ?? "").some((word) => wanted.has(word)));
  return (match ?? assets[0])?.id ?? null;
}

function wordsOf(text: string): string[] {
  return (
    text
      .toLowerCase()
      // A possessive would otherwise leave an "s" that matches any other.
      .replace(/['’]s\b/g, "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word && !STOPWORDS.has(word))
  );
}

/** The styles an instruction asks for. "Informal" and "less formal" do not ask for formal. */
function styleFor(instruction: string): Style {
  const text = instruction.toLowerCase();
  const casual = /informal|less formal|casual|friendly|친근|캐주얼|편하게/.test(text);
  return {
    short: /short|concise|짧/.test(text),
    formal: !casual && /formal|professional|격식|정중/.test(text),
  };
}

/** The campaign's link when it is one a post can carry. */
function linkOf(url: string | null): string | null {
  const trimmed = url?.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    return /^https?:$/.test(new URL(trimmed).protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Form text with every word that holds a number removed ("Spring Sale 2026" →
 * "Spring Sale"), or null when nothing is left. Copy states a number only as
 * a fact it cites.
 */
function withoutNumbers(text: string | null): string | null {
  const words = clean(text ?? "")
    .split(" ")
    .filter((word) => !/\p{N}/u.test(word) && !/^[\p{Sc}%#]+$/u.test(word));
  const kept = words.join(" ").replace(/^[\s\p{Pd},:;|/]+|[\s\p{Pd},:;|/]+$/gu, "");
  return kept || null;
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sentence(text: string): string {
  return /[.!?…。]$/.test(text) ? text : `${text}.`;
}

/** Text cut at a word to at most `max` characters. Only used for wording that holds no fact. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "");
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function unique<T>(values: T[]): T[] {
  return values.filter((value, i) => values.indexOf(value) === i);
}
