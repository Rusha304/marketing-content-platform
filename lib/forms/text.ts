import { z } from "zod";

/**
 * Form submission sends every line break as "\r\n" (two characters), while the
 * browser's maxLength and a textarea's value count it as one "\n". Text is
 * kept with "\n" only, so what is saved is what the person saw and counted.
 */
export function normaliseLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** The length a form text will be saved with: line breaks as one character, trimmed. */
export function savedLength(text: string): number {
  return normaliseLineBreaks(text).trim().length;
}

/**
 * Free text from a form: line breaks normalised first, then trimmed. Chain
 * .min() / .max() as with z.string(); they count what will be saved.
 */
export const formText = () => z.string().overwrite(normaliseLineBreaks).trim();

/** Optional free text: empty becomes null. */
export const optionalFormText = (max: number) =>
  formText()
    .max(max)
    .transform((value) => value || null);

export type FieldProblem = "required" | "tooLong" | "link" | "invalid";

export interface FieldError {
  field: string;
  problem: FieldProblem;
  /** For tooLong: the limit and the length as it would be saved. */
  max?: number;
  length?: number;
}

/**
 * The first field a form failed on, and why, from a zod error and the raw
 * values that were parsed. Reasons come from the value itself, so they hold
 * for unions and transforms alike.
 */
export function fieldError(
  error: z.ZodError,
  raw: Record<string, unknown>,
  limits: Record<string, { max: number; required?: boolean; link?: boolean }>,
): FieldError | null {
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field !== "string" || !(field in limits)) continue;
    const limit = limits[field]!;
    const value = raw[field];
    const text = typeof value === "string" ? value : "";
    const length = savedLength(text);
    if (length === 0 && limit.required) return { field, problem: "required" };
    if (length > limit.max) return { field, problem: "tooLong", max: limit.max, length };
    if (limit.link) return { field, problem: "link" };
    return { field, problem: "invalid" };
  }
  return null;
}
