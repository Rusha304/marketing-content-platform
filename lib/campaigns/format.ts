import type { ChecklistField } from "@/lib/facts/placeholders";
import { valueKind } from "@/lib/facts/placeholders";

/** A value someone typed in to resolve a missing detail, as the reader of `language` expects it written. */
export type TypedValue =
  | { kind: "date"; date: string }
  | { kind: "amount"; amount: number; currency: string }
  | { kind: "percent"; percent: number }
  | { kind: "link"; url: string }
  | { kind: "text"; text: string };

/**
 * The currency the form for a missing price starts on, for a post or campaign
 * in `language`: the one its readers most likely pay in. Spanish is read in
 * Spain, Mexico and across Latin America, and traditional Chinese in Taiwan
 * and Hong Kong, so those start on US dollars like any other language, and
 * the editor picks the right one.
 */
export function defaultCurrencyFor(language: string | null | undefined): string {
  const [primary = "", ...rest] = (language ?? "").trim().toLowerCase().split(/[-_]/);
  switch (primary) {
    case "ko":
      return "KRW";
    case "ja":
      return "JPY";
    case "hi":
      return "INR";
    case "zh":
      return rest.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "USD" : "CNY";
    default:
      return "USD";
  }
}

export function formatValue(value: TypedValue, language: string): string {
  switch (value.kind) {
    case "date":
      return new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${value.date}T00:00:00Z`));
    case "amount": {
      const whole = Number.isInteger(value.amount);
      if (value.currency === "KRW" && language.toLowerCase().startsWith("ko")) {
        return `${new Intl.NumberFormat("ko-KR").format(value.amount)}원`;
      }
      return new Intl.NumberFormat(language, {
        style: "currency",
        currency: value.currency,
        maximumFractionDigits: whole ? 0 : 2,
        minimumFractionDigits: whole ? 0 : 2,
      }).format(value.amount);
    }
    case "percent":
      return `${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value.percent)}%`;
    case "link":
      return value.url;
    case "text":
      return value.text;
  }
}

/** The typed value as fact fields, for saving it as a confirmed fact. */
export function asFact(value: TypedValue, field: ChecklistField, language: string) {
  return {
    valueText: formatValue(value, language),
    valueNumber: value.kind === "amount" ? value.amount : value.kind === "percent" ? value.percent : null,
    currency: value.kind === "amount" ? value.currency : null,
    valueDate: value.kind === "date" ? value.date : null,
    kind: valueKind(field),
  };
}

/** The fact's value as Supply writes it for a reader of `language`: dates and amounts in their own format. */
export function filledValue(
  fact: { value_text: string; value_number: number | null; currency: string | null; value_date: string | null },
  field: ChecklistField,
  language: string,
): string {
  const number = fact.value_number === null ? null : Number(fact.value_number);
  let value: TypedValue = { kind: "text", text: fact.value_text.trim() };
  if ((field === "promo_start_date" || field === "promo_end_date") && fact.value_date) {
    value = { kind: "date", date: fact.value_date.slice(0, 10) };
  } else if ((field === "price" || field === "discount") && number !== null && Number.isFinite(number) && fact.currency) {
    value = { kind: "amount", amount: number, currency: fact.currency.toUpperCase() };
  } else if (field === "discount" && number !== null && Number.isFinite(number) && number > 0 && number <= 100) {
    value = { kind: "percent", percent: number };
  }
  try {
    return formatValue(value, language).trim();
  } catch {
    // A language or currency Intl does not know: the words as the fact has them.
    return fact.value_text.trim();
  }
}

/** The same words, ignoring case and spacing. */
export const sameWords = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
