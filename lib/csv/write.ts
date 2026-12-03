/**
 * One CSV cell. Text a spreadsheet would run as a formula (starting with =,
 * +, -, @, a tab or a carriage return) gets a leading apostrophe, so an
 * attacker-chosen value in the log cannot execute when an owner opens it.
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvRow(values: (string | number | boolean | null | undefined)[]): string {
  return values.map(csvCell).join(",");
}
