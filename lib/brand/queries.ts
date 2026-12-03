import "server-only";
import { DEFAULT_COLORS, DEFAULT_FONTS, type BrandColors, type BrandFonts } from "@/lib/brand/defaults";
import { brandColorsSchema, brandFontsSchema } from "@/lib/brand/schema";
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
    .select("colors, fonts, voice_notes, logo_source_id, updated_at")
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
    saved: true,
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
