import type { FactAttributeName } from "@/lib/campaigns/model";
import { claimValues, type ClaimKind, type ReadOptions } from "@/lib/facts/verify";
import type { ChecklistField } from "@/lib/facts/placeholders";

/**
 * What makes a post sensitive enough for an approval rule: it states a price,
 * a discount or a date. A rule is only as good as this reading, so it errs
 * towards seeing a signal. A post states one when:
 * - its copy has an amount, a percentage or a date the claim finder reads,
 *   in any of the content languages;
 * - it cites a price, discount or promotion date fact;
 * - it shows a price, discount or date a person supplied for the checklist,
 *   in whatever form that value was written into this language;
 * - it repeats, as a bare number ("now only 19.99"), a price or discount that
 *   a fact or the campaign form states.
 */
export const SIGNALS = ["price", "discount", "date"] as const;
export type Signal = (typeof SIGNALS)[number];

export interface SignalContext {
  /** Attributes of the facts the post cites. */
  cited: readonly FactAttributeName[];
  /** The campaign's facts, cited or not. */
  facts: readonly { attribute: FactAttributeName; valueText: string; valueNumber: number | null }[];
  /** What the campaign form says: name, key message, objective details. */
  formTexts: readonly string[];
  /** Values a person supplied for the checklist, as written into this post's language. */
  supplied: readonly { field: ChecklistField; value: string }[];
}

const FROM_CLAIM: Partial<Record<ClaimKind, Signal>> = { amount: "price", percent: "discount", date: "date" };
const FROM_FIELD: Partial<Record<FactAttributeName | ChecklistField, Signal>> = {
  price: "price",
  discount: "discount",
  promo_start_date: "date",
  promo_end_date: "date",
};

const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

export function detectSignals(text: string, context: SignalContext, options: ReadOptions = {}): Signal[] {
  const found = new Set<Signal>();
  // The post is read both in its own language and with none, and what either
  // reading finds counts: Spanish writes 19,99 and 39.000, but es-MX copy
  // often writes 1,500 the English way, which the Spanish reading takes as 1.5.
  // Facts and form texts below keep the plain reading: they are written in
  // their source's language, not the post's.
  const claims = [...claimValues(text), ...(options.language ? claimValues(text, options) : [])];
  for (const claim of claims) {
    const signal = FROM_CLAIM[claim.kind];
    if (signal) found.add(signal);
  }
  for (const attribute of context.cited) {
    const signal = FROM_FIELD[attribute];
    if (signal) found.add(signal);
  }
  for (const value of context.supplied) {
    const signal = FROM_FIELD[value.field];
    if (signal && value.value.trim() && text.includes(value.value.trim())) found.add(signal);
  }

  // Prices and discounts the post may repeat as a bare number.
  const known: { value: number; signal: Signal }[] = [];
  for (const fact of context.facts) {
    const signal = FROM_FIELD[fact.attribute];
    if (signal !== "price" && signal !== "discount") continue;
    if (fact.valueNumber !== null) known.push({ value: fact.valueNumber, signal });
    for (const claim of claimValues(fact.valueText)) if (claim.value !== null) known.push({ value: claim.value, signal });
  }
  for (const form of context.formTexts) {
    for (const claim of claimValues(form)) {
      const signal = FROM_CLAIM[claim.kind];
      if ((signal === "price" || signal === "discount") && claim.value !== null) known.push({ value: claim.value, signal });
    }
  }
  for (const claim of claims) {
    if (claim.kind !== "number" || claim.value === null) continue;
    for (const entry of known) if (same(entry.value, claim.value)) found.add(entry.signal);
  }
  return SIGNALS.filter((signal) => found.has(signal));
}
