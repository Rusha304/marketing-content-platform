"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { COLOR_ROLES, DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { brandKitSchema } from "@/lib/brand/schema";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

export interface BrandState {
  ok?: boolean;
  error?: "invalid" | "notAllowed" | "logoNotImage" | "unexpected";
}

function failure(error: { code?: string; message?: string }): BrandState {
  if (error.message === "logo_not_image") return { error: "logoNotImage" };
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

function revalidate(workspace: string) {
  revalidatePath(`/${workspace}/brand`);
  revalidatePath(`/${workspace}/library`, "layout");
}

/** Saves the colours, fonts and voice notes. Owners only; the database checks. */
export async function saveBrandKit(_previous: BrandState, formData: FormData): Promise<BrandState> {
  const workspace = workspaceIdSchema.safeParse(formData.get("workspace"));
  if (!workspace.success) return { error: "invalid" };
  await requireUser(`/${workspace.data}/brand`);

  const parsed = brandKitSchema.safeParse({
    colors: Object.fromEntries(COLOR_ROLES.map((role) => [role, formData.get(`color-${role}`)])),
    fonts: { heading: formData.get("font-heading"), body: formData.get("font-body") },
    voiceNotes: formData.get("voice_notes") ?? "",
  });
  if (!parsed.success) return { error: "invalid" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("save_brand_kit", {
    ws: workspace.data,
    kit_colors: parsed.data.colors,
    kit_fonts: parsed.data.fonts,
    kit_voice_notes: parsed.data.voiceNotes,
  });
  if (error) return failure(error);
  revalidate(workspace.data);
  return { ok: true };
}

/** Makes an uploaded image the logo, or clears the logo with null. Owners only. */
export async function setBrandLogo(workspace: string, sourceId: string | null): Promise<BrandState> {
  if (!workspaceIdSchema.safeParse(workspace).success) return { error: "invalid" };
  if (sourceId !== null && !z.uuid().safeParse(sourceId).success) return { error: "invalid" };
  await requireUser(`/${workspace}/brand`);

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_brand_logo", {
    ws: workspace,
    // The generated types say string, but the function takes null to clear.
    logo: sourceId as string,
    default_colors: DEFAULT_COLORS,
    default_fonts: DEFAULT_FONTS,
  });
  if (error) return failure(error);
  // A new logo changes the brand's look: the AI reads it again (a logo still being checked is read once it is ready).
  if (sourceId !== null) {
    await supabase.rpc("request_brand_reading", { ws: workspace });
    kickJobRunner();
  }
  revalidate(workspace);
  return { ok: true };
}

/** Asks the AI to read the brand's look again. Owners and editors. */
export async function readBrandAgain(_previous: BrandState, formData: FormData): Promise<BrandState> {
  const workspace = workspaceIdSchema.safeParse(formData.get("workspace"));
  if (!workspace.success) return { error: "invalid" };
  await requireUser(`/${workspace.data}/brand`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_brand_reading", { ws: workspace.data });
  if (error) return failure(error);
  kickJobRunner();
  revalidate(workspace.data);
  return { ok: true };
}

/** The form version of setBrandLogo, for buttons. */
export async function setBrandLogoForm(_previous: BrandState, formData: FormData): Promise<BrandState> {
  const source = formData.get("source");
  return setBrandLogo(String(formData.get("workspace") ?? ""), source ? String(source) : null);
}
