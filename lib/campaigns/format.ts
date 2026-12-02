import type { ChecklistField } from "@/lib/facts/placeholders";
import { valueKind } from "@/lib/facts/placeholders";

/** A value someone typed in to resolve a missing detail, as the reader of `language` expects it written. */
export type TypedValue =
  | { kind: "date"; date: string }
  | { kind: "amount"; amount: number; currency: string }
  | { kind: "percent"; percent: number }
  | { kind: "link"; url: string }
  | { kind: "text"; text: string };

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
