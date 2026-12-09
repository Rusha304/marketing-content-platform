import { readValues } from "@/lib/facts/verify";

/**
 * The figure a detail's new words state, read as the claim check reads copy:
 * a price's amount (and currency when the words name one), a discount's
 * percentage, a date's day. When the words state none, the old figure is
 * cleared rather than kept, so nothing contradicts them.
 */
export function figuresOf(
  attribute: string,
  text: string,
  before: { currency: string | null; value_date: string | null },
): { value_number?: number | null; currency?: string | null; value_date?: string | null } {
  const values = readValues(text);
  if (attribute === "price") {
    const amount = values.find((value) => value.kind === "amount");
    const number = amount ?? values.find((value) => value.kind === "number");
    if (!number || (number.kind !== "amount" && number.kind !== "number")) return { value_number: null };
    const currencies = number.kind === "amount" ? number.currencies : null;
    // "$" names several dollars: the one the detail had, if it is one of them, else the first (US).
    const currency = !currencies?.length ? before.currency : before.currency && currencies.includes(before.currency) ? before.currency : currencies[0]!;
    return { value_number: number.value, currency };
  }
  if (attribute === "discount") {
    const percent = values.find((value) => value.kind === "percent");
    return { value_number: percent && percent.kind === "percent" ? percent.value : null };
  }
  if (attribute === "promo_start_date" || attribute === "promo_end_date") {
    const date = values.find((value) => value.kind === "date");
    if (!date || date.kind !== "date") return { value_date: null };
    const year = date.year ?? (before.value_date ? Number(before.value_date.slice(0, 4)) : null);
    if (!year) return { value_date: null };
    return { value_date: `${year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}` };
  }
  return {};
}
