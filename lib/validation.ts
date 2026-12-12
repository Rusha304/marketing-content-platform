import { CONTENT_LANGUAGES } from "@/lib/campaigns/model";
import { z } from "zod";
import { formText } from "@/lib/forms/text";

export const PASSWORD_MIN_LENGTH = 8;
export const LOCALES = ["en", "ko"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export const ROLES = ["owner", "editor", "reviewer"] as const;
export type Role = (typeof ROLES)[number];

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

const timeZones = new Set(Intl.supportedValuesOf("timeZone").concat("UTC"));

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

export const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(72);

export const credentialsSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});

export const workspaceIdSchema = z.uuid();

export const workspaceNameSchema = formText().min(1).max(120);

export const workspaceSettingsSchema = z.object({
  name: workspaceNameSchema,
  timezone: z.string().refine((value) => timeZones.has(value)),
  default_language: z.enum(CONTENT_LANGUAGES),
  /** Optional: left out, the setting stays as it is. */
  review_written_posts: z.boolean().optional(),
});

export const inviteSchema = z.object({
  email: emailSchema,
  role: z.enum(ROLES),
});

export const roleChangeSchema = z.object({
  member: z.uuid(),
  role: z.enum(ROLES),
});

export function timeZoneOptions(): string[] {
  return [...timeZones].sort();
}

/**
 * Only same-origin paths are allowed after sign-in, so a crafted link cannot
 * send someone to another site.
 */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || value === "") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  try {
    const url = new URL(value, "http://same.origin");
    if (url.origin !== "http://same.origin") return fallback;
    const path = `${url.pathname}${url.search}${url.hash}`;
    // Dot segments can collapse "/.//host" into "//host", which a browser
    // reads as another site, so check the normalised result as well.
    if (path.startsWith("//") || path.includes("\\")) return fallback;
    return path;
  } catch {
    return fallback;
  }
}
