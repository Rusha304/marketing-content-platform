import type { DesiredAction, FactAttributeName, Objective } from "@/lib/campaigns/model";
import type { ChecklistField } from "@/lib/facts/placeholders";

/**
 * The words the offline writer (lib/ai/mock-campaign.ts) uses in one
 * language. Each language writes natively, in its own register and its own
 * way of writing money, discounts and dates.
 */

export interface Style {
  formal: boolean;
  /** Compact wording, with no introduction and no closing call-to-action sentence. */
  short: boolean;
}

/** Everything that changes with the language of the copy. */
export interface Words {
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
  /**
   * An amount in the language's own form when it has one for this currency
   * ("39,000원", "1,299円", "1,299元"), from the number as the locale writes
   * it; null for Intl's form ("₩39,000").
   */
  money?(amount: string, currency: string): string | null;
  /** A percentage off as copy writes it: "20%" by default, "20 %" in Spanish, "8折" in Chinese. */
  discount?(percent: number, locale: string): string;
}

/** Ends a sentence with a full stop unless it already ends one. */
export function sentence(text: string, stop = "."): string {
  return /[.!?…。！？।]$/.test(text) ? text : `${text}${stop}`;
}
