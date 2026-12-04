import type { FontKey } from "@/lib/design/fonts";

export const COLOR_ROLES = ["primary", "secondary", "accent", "background", "text"] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];
export type BrandColors = Record<ColorRole, string>;
// A type, not an interface, so it can be passed where JSON is expected.
export type BrandFonts = { heading: FontKey; body: FontKey };

/** What a workspace uses until an owner saves its kit. */
export const DEFAULT_COLORS: BrandColors = {
  primary: "#1e3a5f",
  secondary: "#5b6b7f",
  accent: "#c2410c",
  background: "#ffffff",
  text: "#111827",
};

export const DEFAULT_FONTS: BrandFonts = { heading: "bricolage-grotesque", body: "noto-sans-kr" };

export const VOICE_NOTES_MAX = 2000;
