import "server-only";
import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors, type BrandFonts } from "@/lib/brand/defaults";
import { brandColorsSchema, brandFontsSchema } from "@/lib/brand/schema";
import { FONT_PAIRINGS } from "@/lib/design/art-schema";
import { createClient } from "@/lib/db/server";
import type { Json } from "@/lib/db/types";
import { SIGNED_URL_SECONDS } from "@/lib/config";

export type LogoState = "none" | "processing" | "waiting" | "failed" | "ready";

export interface BrandLogo {
  state: LogoState;
  sourceId: string | null;
  name: string | null;
  /** A short-lived link to the image, when it is ready. */
  url: string | null;
  errorCode: string | null;
  errorParams: Json;
}

export interface BrandKit {
  colors: BrandColors;
  fonts: BrandFonts;
  voiceNotes: string;
  logo: BrandLogo;
  /** False until an owner first saves the kit; the defaults apply until then. */
  saved: boolean;
  updatedAt: string | null;
}

const NO_LOGO: BrandLogo = { state: "none", sourceId: null, name: null, url: null, errorCode: null, errorParams: {} };

/**
 * The workspace's brand kit, or the defaults when no owner has saved one, so
 * callers never handle a missing kit. The logo counts once the job runner has
 * checked its bytes and recorded the image.
 */
export async function getBrandKit(workspace: string): Promise<BrandKit> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("brand_kits")
    .select("colors, fonts, voice_notes, logo_source_id, updated_at, colors_saved")
    .eq("workspace_id", workspace)
    .maybeSingle();
  if (error) throw new Error(`Could not load the brand kit: ${error.message}`);
  if (!data) {
    return { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, voiceNotes: "", logo: NO_LOGO, saved: false, updatedAt: null };
  }
  const colors = brandColorsSchema.safeParse(data.colors);
  const fonts = brandFontsSchema.safeParse(data.fonts);
  return {
    colors: colors.success ? colors.data : DEFAULT_COLORS,
    fonts: fonts.success ? fonts.data : DEFAULT_FONTS,
    voiceNotes: data.voice_notes,
    logo: data.logo_source_id ? await resolveLogo(data.logo_source_id) : NO_LOGO,
    // A kit that only holds a logo has not had its colours chosen yet.
    saved: data.colors_saved,
    updatedAt: data.updated_at,
  };
}

async function resolveLogo(sourceId: string): Promise<BrandLogo> {
  const supabase = await createClient();
  const [source, asset] = await Promise.all([
    supabase.from("sources").select("title, status, error_code, error_params").eq("id", sourceId).maybeSingle(),
    supabase
      .from("assets")
      .select("bucket, storage_path")
      .eq("source_id", sourceId)
      .eq("kind", "image")
      .eq("bucket", "sources")
      .maybeSingle(),
  ]);
  if (!source.data) return NO_LOGO;
  const base = { ...NO_LOGO, sourceId, name: source.data.title };
  if (source.data.status === "failed") {
    return { ...base, state: "failed", errorCode: source.data.error_code, errorParams: source.data.error_params };
  }
  // The job runner records the image once its bytes pass the checks, before
  // any AI model describes it, so the logo does not wait on AI quota.
  if (asset.data) {
    const signed = await supabase.storage.from("sources").createSignedUrl(asset.data.storage_path, SIGNED_URL_SECONDS);
    return { ...base, state: "ready", url: signed.data?.signedUrl ?? null };
  }
  if (source.data.status === "ready") return { ...base, state: "failed", errorCode: "failed" };
  return { ...base, state: source.data.status === "needs_model" ? "waiting" : "processing" };
}

/** What the AI read off the brand, for the Brand page to offer. */
export interface BrandSuggestion {
  palette: Record<string, string>;
  fonts: { heading: string; body: string } | null;
  pairing: string | null;
  mood: string[];
  imagery: string;
  notes: string;
  updatedAt: string;
}

export async function getBrandSuggestion(workspace: string): Promise<BrandSuggestion | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("brand_suggestions").select("suggestion, updated_at").eq("workspace_id", workspace).maybeSingle();
  if (!data) return null;
  const read = data.suggestion as { palette?: unknown; fonts?: unknown; mood?: unknown; imagery?: unknown; notes?: unknown };
  const palette = brandColorsSchema.safeParse(read.palette);
  if (!palette.success) return null;
  const pairing = typeof read.fonts === "string" && read.fonts in FONT_PAIRINGS ? (read.fonts as keyof typeof FONT_PAIRINGS) : null;
  const pair = pairing ? FONT_PAIRINGS[pairing] : null;
  return {
    palette: palette.data,
    fonts: pair ? { heading: pair.heading, body: pair.body } : null,
    pairing,
    mood: Array.isArray(read.mood) ? read.mood.filter((word): word is string => typeof word === "string").slice(0, 6) : [],
    imagery: typeof read.imagery === "string" ? read.imagery : "",
    notes: typeof read.notes === "string" ? read.notes : "",
    updatedAt: data.updated_at,
  };
}

/** Whether the AI is reading the brand's look now (a new logo or style reference, or asked again). */
export async function brandReadingPending(workspace: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("brand_reading_pending", { ws: workspace });
  return data === true;
}
