import type { ContentType } from "@/lib/analytics/taxonomy";

/**
 * One chart colour per content type, the same on every chart, legend and dot,
 * so a type is recognised by colour once it has been read by name. The
 * colours are the theme's --chart-1..8 (app/globals.css), whose contrast is
 * tested in both themes; colour is never the only cue.
 */
export const CONTENT_TYPE_COLOR: Record<ContentType, string> = {
  informative: "var(--chart-1)",
  entertaining: "var(--chart-2)",
  promotional: "var(--chart-3)",
  inspirational: "var(--chart-4)",
  behind_the_scenes: "var(--chart-5)",
  announcement: "var(--chart-6)",
  social_proof: "var(--chart-7)",
  interactive: "var(--chart-8)",
};

/** Colours for series that are not content types (strategies being compared, say), in order. */
export const SERIES_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-5)", "var(--chart-4)"] as const;
