/**
 * Which of the material's details the campaign form shows first, and which
 * of them wait for a person's "yes". Pure and cheap: the form works this out
 * again on every key press.
 */

/** Kinds of detail the owner can switch off in one go. */
export const SWITCHABLE = ["price", "discount", "promo_start_date", "promo_end_date"] as const;

const SWITCHABLE_SET: ReadonlySet<string> = new Set(SWITCHABLE);

export interface RankedDetail {
  id: string;
  subject: string;
  attribute: string;
  value: string;
  state: "confirmed" | "usable" | "agreed" | "check";
}

/** What the person typed about the campaign. */
export interface Brief {
  name: string;
  keyMessage: string;
  objectiveDetails: string;
  audience: string;
}

/** Words that say nothing about which details fit. */
const STOP = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "for", "from", "get", "has", "have", "in", "into", "is", "it",
  "its", "more", "new", "now", "of", "on", "or", "our", "out", "so", "than", "that", "the", "their", "them", "this", "to",
  "up", "us", "we", "who", "will", "with", "you", "your", "all", "any", "every", "just", "only", "also", "about", "like",
  "people", "customers", "customer", "anyone", "everyone", "local", "nearby", "want", "wants", "looking",
  "그리고", "위한", "있는", "하는", "모든", "우리", "고객", "분들", "사람",
]);

const HANGUL = /[가-힣]/u;

/** The words of a text, lower-cased, without filler words, numbers or single letters. */
export function words(text: string): string[] {
  return [
    ...new Set(
      text
        .normalize("NFC")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length >= 2 && /\p{L}/u.test(word) && !STOP.has(word)),
    ),
  ];
}

/**
 * Whether two words are the same word: "weekend" and "weekends", or
 * "파스타" and "파스타를" (Korean adds endings to the word itself).
 */
function same(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const least = HANGUL.test(short) ? 2 : 3;
  return short.length >= least && long.length - short.length <= 3 && long.startsWith(short);
}

function hits(query: string[], text: string[]): number {
  return query.filter((word) => text.some((other) => same(word, other))).length;
}

/** How well a detail fits what was typed: words shared with its subject count double. */
export function relevance(detail: Pick<RankedDetail, "subject" | "value">, query: string[]): { score: number; subject: number } {
  const subject = hits(query, words(detail.subject));
  return { score: subject * 2 + hits(query, words(detail.value)), subject };
}

export const MOST_SHOWN = 8;
const LEAST_SHOWN = 3;
const SHOWN_BEFORE_TYPING = 5;

/**
 * The details that fit the campaign, shown first, and the rest. Prices,
 * discounts and dates of what the campaign names are always kept; at most
 * about eight others, the best fits first. With little typed yet, the AI's
 * pick of key details, then details that need nothing from the person, fill
 * a few rows. Rows the
 * person already worked on (`pinned`) stay. Both lists keep the order the
 * details came in, so rows do not jump about while the person types.
 */
export function pickDetails<T extends RankedDetail>(
  details: T[],
  brief: Brief,
  keyFacts: string[] = [],
  pinned: string[] = [],
): { shown: T[]; rest: T[] } {
  const query = words([brief.name, brief.keyMessage, brief.objectiveDetails, brief.audience].join(" "));
  const aiRank = (id: string) => {
    const at = keyFacts.indexOf(id);
    return at === -1 ? Number.POSITIVE_INFINITY : at;
  };
  const scored = details.map((detail, index) => ({ detail, index, ...relevance(detail, query) }));
  const matched = scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || aiRank(a.detail.id) - aiRank(b.detail.id) || a.index - b.index);

  const picked = new Set<string>();
  // The campaign's own prices, discounts and dates are always there to check.
  for (const entry of matched) if (entry.subject > 0 && SWITCHABLE_SET.has(entry.detail.attribute)) picked.add(entry.detail.id);
  for (const entry of matched) if (picked.size < MOST_SHOWN) picked.add(entry.detail.id);

  const least = query.length === 0 ? SHOWN_BEFORE_TYPING : LEAST_SHOWN;
  // A guess should not ask for anything: details that wait for a "yes" come last.
  const waits = (detail: RankedDetail) =>
    SWITCHABLE_SET.has(detail.attribute) && (detail.state === "agreed" || detail.state === "check");
  const fillers = [
    ...keyFacts.filter((id) => details.some((detail) => detail.id === id)),
    ...details.filter((detail) => !waits(detail)).map((detail) => detail.id),
    ...details.filter(waits).map((detail) => detail.id),
  ];
  for (const id of fillers) {
    if (picked.size >= least) break;
    picked.add(id);
  }
  for (const id of pinned) if (details.some((detail) => detail.id === id)) picked.add(id);

  return {
    shown: details.filter((detail) => picked.has(detail.id)),
    rest: details.filter((detail) => !picked.has(detail.id)),
  };
}

/** Whether the posts may mention the detail: neither it nor its kind is switched off. */
export function isMentioned(detail: Pick<RankedDetail, "id" | "attribute">, excludedFacts: string[], excludedAttributes: string[]): boolean {
  return !excludedFacts.includes(detail.id) && !excludedAttributes.includes(detail.attribute);
}

/** A switched-on price, discount or date nobody has confirmed: the row asks "Is this right?". */
export function needsYes(detail: RankedDetail, excludedFacts: string[], excludedAttributes: string[]): boolean {
  return (
    isMentioned(detail, excludedFacts, excludedAttributes) &&
    SWITCHABLE_SET.has(detail.attribute) &&
    (detail.state === "agreed" || detail.state === "check")
  );
}
