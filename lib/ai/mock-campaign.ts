import { CONTENT_TYPE_RECIPES, contentTypeOpening } from "@/lib/ai/content-types";
import { IMAGE_TEXT_LIMITS, type CampaignDraft, type PostDraft, type Rewrite, type Transcreation } from "@/lib/ai/schemas";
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
import { wordsFor, type Style, type Words } from "@/lib/ai/mock-words";
import { mockAdaptation } from "@/lib/ai/mock-words/notes";

/**
 * The offline campaign writer used when AI_MOCK=1, so drafting, transcreation
 * and single-post rewrites work with no AI keys. It keeps the rules the prompts
 * give a model: every price, date, discount, number or contact comes from a
 * fact and is cited in the claims; a missing detail becomes a placeholder
 * token; each post fits its channel. It is rule-based and deterministic.
 *
 * Copy is written natively in English, Korean, Spanish, Japanese, Chinese and
 * Hindi (lib/ai/mock-words). Any other language gets English text under the
 * requested tag, with amounts and dates still formatted for that tag, so the
 * rest of the product can be tried end to end.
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

/**
 * The order details are written in for a content type: an announcement puts
 * its dates first, a post that teaches, inspires or shows the business puts
 * what the offer is first, and the rest keep the offer first.
 */
function slotsFor(type: ContentType | null | undefined): FactAttributeName[] {
  const first: FactAttributeName[] =
    type === "announcement"
      ? ["promo_start_date", "promo_end_date"]
      : type === "informative" || type === "inspirational" || type === "behind_the_scenes"
        ? ["feature"]
        : [];
  return [...first, ...SLOTS.filter((slot) => !first.includes(slot))];
}

/** Words too common to make a hashtag or to match an asset by. */
const STOPWORDS = new Set([
  "a", "an", "and", "are", "at", "be", "by", "for", "from", "in", "is", "it", "its",
  "of", "on", "or", "our", "the", "this", "that", "to", "us", "we", "with", "you", "your",
]);

const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

const PLAIN: Style = { formal: false, short: false };

interface Context {
  input: DraftInput;
  words: Words;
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
    adaptation: mockAdaptation(input.language) ?? undefined,
  };
}

/**
 * The same campaign written afresh in input.language, from the facts and the
 * form rather than from the first draft, so it is never a word-for-word copy.
 * The brief is in the first language and only guides a model; the offline
 * writer has nothing to take from it.
 */
export function mockTranscreate(input: DraftInput & { brief: CampaignDraft["brief"] }): Transcreation {
  return { posts: draftPosts(contextFor(input)), adaptation: mockAdaptation(input.language) ?? undefined };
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
  const words = wordsFor(input.language);
  const name = withoutNumbers(campaign.name);
  const required = new Set<FactAttributeName>();
  for (const requirement of requirements(campaign.objective, campaign.desiredAction)) {
    for (const option of requirement.anyOf) if (option !== "target_link") required.add(option);
  }
  return {
    input,
    words,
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
  // The post's place in the campaign picks its shape, so a rewrite keeps the shape its draft had.
  const channelIndex = Math.max(0, unique(input.campaign.channels).indexOf(plan.channel));
  const opening = context.name
    ? contentTypeOpening(
        input.campaign.contentType,
        input.language,
        context.name,
        plan.style.formal,
        channelIndex,
        plan.facts.some((fact) => fact.attribute === "promo_start_date" || fact.attribute === "promo_end_date"),
      )
    : null;
  const facts = factLines(context, plan.facts, plan.style);
  const lines = buildLines(context, plan.style, facts, plan.missing, cta, opening?.text ?? null);
  const fitted = fitCaption(lines, plan.hashtags.slice(0, hashtagCap(limits)), plan.link, limits);

  const carousel = takesCarousel(limits) && plan.facts.length >= 2;
  const format: PostFormat = carousel ? "carousel" : "single";
  // Slides are not part of the counted length, so they may keep a detail the
  // caption had to drop; the claims below cover both.
  const details = carousel ? detailLines(lines) : [];
  const slides = carousel ? slidesFor(context, plan.style, details, lines, cta, opening?.text ?? null) : undefined;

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
    concept: conceptFor(channelIndex, context, opening?.shape ?? null),
    imageText: imageTextFor(context, fitted.lines, cta),
    link: plan.link,
    hashtags: fitted.hashtags,
    ...(slides ? { slides } : {}),
    claims: [...claims].map(([factId, text]) => ({ text, factId })),
    templateKey:
      plan.previous?.format === format ? plan.previous.templateKey : defaultTemplate(format, plan.assetId !== null),
    assetId: plan.assetId,
  };
}

/** Angles the offline writer takes, one per channel, so posts in a campaign differ. */
const ANGLES = [
  { angle: "Lead with the offer", hook: "What you get and why now", visual: "The product up close, offer in a bold badge" },
  { angle: "The benefit in everyday life", hook: "How it helps the reader", visual: "A calm scene with plenty of space for the headline" },
  { angle: "The story behind it", hook: "Who makes it and why", visual: "Warm, editorial layout with a soft colour block" },
  { angle: "A clear call to act", hook: "One simple next step", visual: "Bold type on the brand colour, button front and centre" },
] as const;

/**
 * The post's concept. A campaign with a content type gets that type's angle
 * in the shape the post opens with, labelled; otherwise one of the angles.
 */
function conceptFor(index: number, context: Context, shape: string | null): PostDraft["concept"] {
  const type = context.input.campaign.contentType;
  if (type) {
    const recipe = CONTENT_TYPE_RECIPES[type];
    const named = (shape ?? recipe.shapes[index % recipe.shapes.length]!).slice(0, 120);
    return {
      angle: `${type.replace(/_/g, " ")}, as ${named}`,
      hook: clip(context.name ? `${recipe.opening}: ${context.name}` : recipe.opening, 300),
      // A picture idea, which the offline art director may illustrate; the type's layout nudge reaches it separately.
      visual: ANGLES[index % ANGLES.length]!.visual,
      type,
      shape: named,
    };
  }
  const base = ANGLES[index % ANGLES.length]!;
  return { ...base, hook: context.name ? `${base.hook}: ${context.name}` : base.hook };
}

/** Text cut at a word to at most `max` characters, with no ellipsis: graphic text is written to fit, never cut. */
function fitWords(text: string, max: number): string {
  const chars = Array.from(text.trim());
  if (chars.length <= max) return text.trim();
  const head = chars.slice(0, max).join("");
  const space = head.lastIndexOf(" ");
  return (space > max / 3 ? head.slice(0, space) : head).replace(/[\s,;:.!?\-–—]+$/u, "");
}

/**
 * The graphic's own words: the headline, the post's strongest line (a price
 * or offer first), the call to action and, for a discount, a badge. Every
 * value in them comes from a line the post already cites.
 */
function imageTextFor(context: Context, lines: Line[], cta: string): NonNullable<PostDraft["imageText"]> {
  const facts = lines.filter((line) => line.kind === "fact");
  // An announcement shows its date on the graphic; the others their price or offer.
  const leads: Line["slot"][] =
    context.input.campaign.contentType === "announcement" ? ["promo_start_date", "promo_end_date", "price", "discount"] : ["price", "discount"];
  const lead =
    leads.map((slot) => facts.find((line) => line.slot === slot)).find(Boolean) ?? facts[0] ?? lines.find((line) => line.kind === "optional");
  const subline = lead && Array.from(lead.text).length <= IMAGE_TEXT_LIMITS.subline ? lead.text : "";
  const discount = facts.find((line) => line.slot === "discount");
  const badge = discount && Array.from(discount.text).length <= IMAGE_TEXT_LIMITS.badge ? discount.text : null;
  return {
    headline: fitWords(context.headline.replace(/…$/u, ""), IMAGE_TEXT_LIMITS.headline),
    subline,
    cta: Array.from(cta).length <= IMAGE_TEXT_LIMITS.cta ? cta : fitWords(cta, IMAGE_TEXT_LIMITS.cta),
    badge,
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
      return { value: context.words.discount?.(number, context.locale) ?? `${number}%`, amount: true };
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
    // Korean, Japanese and Chinese write their own currency after the number: 39,000원, 1,299円, 1,299元.
    const native = context.words.money?.(new Intl.NumberFormat(context.locale, { maximumFractionDigits }).format(amount), currency);
    if (native) return native;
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

function buildLines(
  context: Context,
  style: Style,
  facts: FactLine[],
  missing: ChecklistField[],
  cta: string,
  opening: string | null,
): Line[] {
  const { words, input } = context;
  const { objective } = input.campaign;
  const lines: Line[] = [];
  const add = (text: string, kind: Line["kind"], slot: Line["slot"], rank: number, factId: string | null = null) =>
    lines.push({ text, kind, slot, rank, factId });

  if (!style.short) {
    if (context.name) add(opening ?? words.hook(objective, context.name, style.formal), "optional", "intro", HOOK_RANK);
    if (context.keyMessage) add(words.keyMessage(context.keyMessage), "optional", "intro", KEY_MESSAGE_RANK);
  }
  for (const slot of slotsFor(input.campaign.contentType)) {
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

function slidesFor(
  context: Context,
  style: Style,
  details: Line[],
  lines: Line[],
  cta: string,
  opening: string | null,
): PostDraft["slides"] {
  const { words, input } = context;
  const cover = context.keyMessage
    ? words.keyMessage(context.keyMessage)
    : context.name
      ? (opening ?? words.hook(input.campaign.objective, context.name, style.formal))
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
    // Letters and the marks on them: Devanagari vowel signs are marks.
    const tag = word.normalize("NFC").replace(/[^\p{L}\p{M}]/gu, "");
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
