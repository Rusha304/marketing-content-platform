import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors, type BrandFonts } from "@/lib/brand/defaults";
import { colorsFromPalette } from "@/lib/brand/palette";
import { brandColorsSchema, brandFontsSchema } from "@/lib/brand/schema";
import type { Database, Json } from "@/lib/db/types";
import { FONT_PAIRINGS, type FontPairing } from "@/lib/design/art-schema";

/**
 * The colours and fonts a workspace's graphics are drawn with, in order of
 * authority: what an owner saved in the brand kit; else what the AI read off
 * the brand (logo, style references, website); else the palette named in the
 * style profile; else the app's defaults. Works with any client, so the job
 * runner and pages agree.
 */
export interface EffectiveLook {
  colors: BrandColors;
  fonts: BrandFonts;
  /** Where the colours came from. */
  from: "kit" | "ai" | "style" | "default";
  /** The AI's reading of the brand, when there is one: mood words and image style. */
  mood: string[];
  imagery: string;
  /** How the logo is drawn, when the AI read it. */
  logoTone: "dark" | "light" | "colorful" | null;
}

/** The parts of the AI's brand reading the look uses (lib/ai/schemas.ts BrandReading). */
interface StoredSuggestion {
  palette?: Partial<BrandColors>;
  fonts?: string;
  mood?: string[];
  imagery?: string;
  logo?: { tone?: "dark" | "light" | "colorful" } | null;
}

function suggestionColors(suggestion: StoredSuggestion | null): BrandColors | null {
  const parsed = brandColorsSchema.safeParse(suggestion?.palette);
  return parsed.success ? parsed.data : null;
}

function suggestionFonts(suggestion: StoredSuggestion | null): BrandFonts | null {
  const key = suggestion?.fonts as FontPairing | undefined;
  const pair = key && key in FONT_PAIRINGS ? FONT_PAIRINGS[key] : null;
  return pair ? { heading: pair.heading, body: pair.body } : null;
}

export async function effectiveLook(db: SupabaseClient<Database>, workspace: string): Promise<EffectiveLook> {
  const [kit, suggestion, style] = await Promise.all([
    db.from("brand_kits").select("colors, fonts, colors_saved").eq("workspace_id", workspace).maybeSingle(),
    db.from("brand_suggestions").select("suggestion").eq("workspace_id", workspace).maybeSingle(),
    db.from("style_profiles").select("visual").eq("workspace_id", workspace).maybeSingle(),
  ]);
  if (kit.error) throw new Error(`Could not load the brand kit: ${kit.error.message}`);
  const read = (suggestion.data?.suggestion ?? null) as StoredSuggestion | null;
  const extras = {
    mood: Array.isArray(read?.mood) ? read.mood.filter((word): word is string => typeof word === "string").slice(0, 6) : [],
    imagery: typeof read?.imagery === "string" ? read.imagery : "",
    logoTone: read?.logo?.tone ?? null,
  };
  const kitColors = brandColorsSchema.safeParse(kit.data?.colors);
  const kitFonts = brandFontsSchema.safeParse(kit.data?.fonts);
  if (kit.data?.colors_saved && kitColors.success) {
    return { colors: kitColors.data, fonts: kitFonts.success ? kitFonts.data : DEFAULT_FONTS, from: "kit", ...extras };
  }
  // A kit row that only holds a logo keeps its fonts if an owner saved them before; colours stay open.
  const fonts = suggestionFonts(read) ?? (kitFonts.success && kit.data?.colors_saved ? kitFonts.data : DEFAULT_FONTS);
  const fromAi = suggestionColors(read);
  if (fromAi) return { colors: fromAi, fonts, from: "ai", ...extras };
  const fromStyle = colorsFromPalette(style.data?.visual as Json | undefined);
  if (fromStyle) return { colors: fromStyle, fonts, from: "style", ...extras };
  return { colors: DEFAULT_COLORS, fonts, from: "default", ...extras };
}
