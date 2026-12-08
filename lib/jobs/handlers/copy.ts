import type { ContextFact, GenerationContext } from "@/lib/campaigns/context";
import type { Database } from "@/lib/db/types";
import { readDesign } from "@/lib/design/document";
import { placeholdersIn, unknownTokens } from "@/lib/facts/placeholders";
import { readValues, sameValue, type CopyField, type ReadValue } from "@/lib/facts/verify";

/**
 * What a post says, part by part, as the rule checks read it. Shared by the
 * check (campaign.ts) and the AI pipeline (pipeline.ts), which also checks the
 * reviewer's description of the graphic against it.
 */

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];

/**
 * The words written for the graphic, and the design slot each is drawn in.
 * Only a single image draws them (lib/design/compose.ts frameText); a
 * carousel draws its slides instead.
 */
const IMAGE_TEXT_SLOTS = { headline: "0:headline", subline: "0:subhead", cta: "0:cta", badge: "0:badge" } as const;
export type ImageTextKey = keyof typeof IMAGE_TEXT_SLOTS;
const IMAGE_TEXT_KEYS = Object.keys(IMAGE_TEXT_SLOTS) as ImageTextKey[];

/** What a design adds to a post's copy: the text typed into it, and which of the graphic's own words that replaces. */
export interface TypedText {
  typed: CopyField[];
  replaced: Set<ImageTextKey>;
}

export const NOTHING_TYPED: TypedText = { typed: [], replaced: new Set() };

export function typedText(scene: unknown): TypedText {
  // What the app cannot read it does not draw either, so there is nothing to check.
  const text = readDesign(scene, "announcement").text as Record<string, string | undefined>;
  const typed = Object.values(text)
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map((value) => ({ field: "graphic" as const, text: value }));
  // Typed text wins even when empty: the slot then shows nothing.
  const replaced = new Set(IMAGE_TEXT_KEYS.filter((key) => text[IMAGE_TEXT_SLOTS[key]] !== undefined));
  return { typed, replaced };
}

/**
 * What the post's copy says, part by part, for the claim check. The words
 * written for the graphic count where the graphic shows them: a person who
 * typed over one in the editor sees their own text there, so a flag on the
 * hidden words could never be cleared by editing.
 */
export function copyFields(post: PostRow, design: TypedText = NOTHING_TYPED): CopyField[] {
  const fields: CopyField[] = [
    { field: "headline", text: post.headline },
    { field: "caption", text: post.caption },
    { field: "cta", text: post.cta },
  ];
  for (const slide of (Array.isArray(post.slides) ? post.slides : []) as { headline?: string; body?: string }[]) {
    fields.push({ field: "slide", text: [slide.headline, slide.body].filter(Boolean).join("\n") });
  }
  for (const tag of post.hashtags) fields.push({ field: "hashtag", text: `#${tag}` });
  if (post.link) fields.push({ field: "link", text: post.link });
  if (post.format === "single") {
    const image = (post.image_text ?? {}) as Partial<Record<ImageTextKey, unknown>>;
    for (const key of IMAGE_TEXT_KEYS) {
      const value = image[key];
      if (!design.replaced.has(key) && typeof value === "string" && value.trim()) fields.push({ field: "graphic", text: value });
    }
  }
  return [...fields, ...design.typed];
}

/**
 * The values a fact states. Its text is read in the post's language as well
 * as in English (facts carry no language of their own), and its typed value
 * counts too, so a Spanish "19,99 €" or a day-first date is still matched.
 */
function factValues(fact: ContextFact, language: string): { fromText: ReadValue[]; all: ReadValue[] } {
  const fromText = [...readValues(fact.valueText, { language }), ...readValues(fact.valueText, { language: "en" })];
  const typed: ReadValue[] = [];
  if (fact.valueNumber !== null && Number.isFinite(fact.valueNumber)) {
    if (fact.currency) typed.push({ kind: "amount", value: fact.valueNumber, currencies: [fact.currency.toUpperCase()] });
    else if (fact.attribute === "price") typed.push({ kind: "amount", value: fact.valueNumber, currencies: null });
    else if (fact.attribute === "discount") typed.push({ kind: "percent", value: fact.valueNumber });
  }
  const date = fact.valueDate ? /^(\d{4})-(\d{2})-(\d{2})/.exec(fact.valueDate) : null;
  if (date) typed.push({ kind: "date", year: Number(date[1]), month: Number(date[2]), day: Number(date[3]) });
  return { fromText, all: [...fromText, ...typed] };
}

/**
 * Values in the copy that a fact the owner left out states (a price, a
 * date...), so a post never mentions what the owner chose not to. Plain words
 * count too when the fact's value is a short phrase without a number.
 */
export function excludedMentions(copy: CopyField[], excluded: GenerationContext["excluded"], language: string): string[] {
  if (excluded.length === 0) return [];
  const text = copy.filter((part) => part.field !== "link").map((part) => part.text).join("\n");
  const values = readValues(text, { language });
  const found = new Set<string>();
  for (const fact of excluded) {
    const stated = factValues(fact, language);
    for (const value of values) {
      if (stated.all.some((other) => sameValue(other, value))) found.add(value.text);
    }
    if (stated.fromText.length === 0) {
      const phrase = fact.valueText.trim().toLowerCase();
      if (phrase.length >= 4 && phrase.length <= 60 && text.toLowerCase().includes(phrase)) found.add(fact.valueText.trim());
    }
  }
  return [...found];
}

/**
 * The reviewer's description of the graphic, kept only when it states no
 * more than the post does: every number, price and date in it is in the
 * post's own words (which the checks read), it mentions nothing the owner
 * left out, and it has no placeholder a screen reader would read out. Null
 * otherwise; publishing then describes the image by its headline.
 */
export function checkedAltText(
  alt: string | null | undefined,
  copy: CopyField[],
  excluded: GenerationContext["excluded"],
  language: string,
): string | null {
  const text = (alt ?? "").trim().slice(0, 1000);
  if (!text) return null;
  if (text.includes("{{") || placeholdersIn(text).length > 0 || unknownTokens(text).length > 0) return null;
  const said = readValues(copy.map((part) => part.text).join("\n"), { language });
  if (readValues(text, { language }).some((value) => !said.some((other) => sameValue(other, value)))) return null;
  if (excludedMentions([{ field: "caption", text }], excluded, language).length > 0) return null;
  return text;
}
