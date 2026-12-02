import { z } from "zod";
import { COLOR_ROLES, VOICE_NOTES_MAX, type BrandColors } from "@/lib/brand/defaults";
import { normalizeHex } from "@/lib/design/color";
import { BODY_FONT_KEYS, HEADING_FONT_KEYS } from "@/lib/design/fonts";

const color = z.string().transform((value, context) => {
  const hex = normalizeHex(value);
  if (!hex) {
    context.addIssue({ code: "custom", message: "Not a colour" });
    return z.NEVER;
  }
  return hex;
});

export const brandColorsSchema = z.object(
  Object.fromEntries(COLOR_ROLES.map((role) => [role, color])) as Record<keyof BrandColors, typeof color>,
);

export const brandFontsSchema = z.object({
  heading: z.enum(HEADING_FONT_KEYS),
  body: z.enum(BODY_FONT_KEYS),
});

/**
 * Text from a textarea, trimmed, with line breaks counted once. Browsers send
 * form text with CRLF line breaks while a textarea counts each as one
 * character, so without this a note at the limit would be refused.
 */
export const multilineText = (max: number) =>
  z
    .string()
    .transform((text) => text.replace(/\r\n?/g, "\n"))
    .pipe(z.string().trim().max(max));

export const brandKitSchema = z.object({
  colors: brandColorsSchema,
  fonts: brandFontsSchema,
  voiceNotes: multilineText(VOICE_NOTES_MAX),
});
