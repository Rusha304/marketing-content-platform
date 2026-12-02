/**
 * A required detail the sources do not give is never guessed. The copy holds a
 * placeholder token such as {{confirm:promo_end_date}} instead, shown as a
 * chip until someone supplies the value.
 */

export const CHECKLIST_FIELDS = [
  "price",
  "discount",
  "promo_start_date",
  "promo_end_date",
  "feature",
  "terms",
  "contact",
  "location",
  "hours",
  "link",
] as const;
export type ChecklistField = (typeof CHECKLIST_FIELDS)[number];

/** How a missing detail is typed in when someone resolves it. */
export function valueKind(field: ChecklistField): "date" | "amount" | "percent" | "link" | "text" {
  switch (field) {
    case "promo_start_date":
    case "promo_end_date":
      return "date";
    case "price":
      return "amount";
    case "discount":
      return "percent";
    case "link":
      return "link";
    default:
      return "text";
  }
}

const TOKEN = /\{\{confirm:([a-z_]+)\}\}/g;

export function placeholder(field: ChecklistField): string {
  return `{{confirm:${field}}}`;
}

function isField(value: string): value is ChecklistField {
  return (CHECKLIST_FIELDS as readonly string[]).includes(value);
}

/** The fields whose tokens appear in the text, in order of first appearance. */
export function placeholdersIn(text: string): ChecklistField[] {
  const found: ChecklistField[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const field = match[1]!;
    if (isField(field) && !found.includes(field)) found.push(field);
  }
  return found;
}

export function replacePlaceholder(text: string, field: ChecklistField, value: string): string {
  return text.replaceAll(placeholder(field), value);
}

/** The text with every token removed, for checks that must not read them as claims. */
export function withoutPlaceholders(text: string): string {
  return text.replace(TOKEN, " ");
}

/**
 * Splits text into plain parts and tokens, for showing tokens as chips. A token
 * for an unknown field stays plain text.
 */
export function splitPlaceholders(text: string): ({ text: string } | { field: ChecklistField })[] {
  const parts: ({ text: string } | { field: ChecklistField })[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const field = match[1]!;
    if (!isField(field)) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ field });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
