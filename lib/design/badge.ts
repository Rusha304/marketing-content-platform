import { withoutPlaceholders } from "@/lib/facts/placeholders";

/** At most this many characters: a badge is a few words. */
export const BADGE_MAX = 28;

/**
 * A digit (in any script), a currency sign or a percent sign. A badge is the
 * offer itself ("20% off", "$39", "3만원"), so words that only name what the
 * offer is on ("Pro plan") are left for the copy to say.
 */
const OFFER_FIGURE = /[\p{N}\p{Sc}%％]/u;

/**
 * The badge text for a post: the words of its first claim backed by a discount
 * fact, or failing that a price fact, that carry a figure. Only words that
 * appear in the post's own copy count, since that is what the claim check has
 * read, and never a fact a person has rejected since.
 */
export function pickBadge(
  claims: { text: string; factId: string }[],
  facts: Map<string, { attribute: string; status: string }>,
  copy: string,
): string | null {
  const haystack = withoutPlaceholders(copy).toLocaleLowerCase();
  for (const wanted of ["discount", "price"]) {
    for (const claim of claims) {
      const fact = facts.get(claim.factId);
      if (!fact || fact.attribute !== wanted || fact.status === "rejected") continue;
      const text = claim.text.trim();
      if (text.length === 0 || Array.from(text).length > BADGE_MAX || !OFFER_FIGURE.test(text)) continue;
      if (haystack.includes(text.toLocaleLowerCase())) return text;
    }
  }
  return null;
}
