"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { DesignDoc, MAX_DESIGN_BYTES } from "@/lib/design/document";
import { imageLinks } from "@/lib/design/queries";
import { kickJobRunner } from "@/lib/jobs/kick";
import { listAssets } from "@/lib/library/assets";
import { workspaceIdSchema } from "@/lib/validation";

export interface SaveDesignResult {
  ok?: boolean;
  revision?: number;
  error?: "invalid" | "tooLarge" | "stale" | "locked" | "busy" | "notAllowed" | "unexpected";
}

const saveInput = z.object({
  workspace: workspaceIdSchema,
  campaign: z.uuid(),
  post: z.uuid(),
  revision: z.number().int().min(0),
  doc: DesignDoc,
});

/** Saves a post's design. A save over a newer revision is refused, so nobody's work is lost silently. */
export async function saveDesign(input: unknown): Promise<SaveDesignResult> {
  const parsed = saveInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, post, revision, doc } = parsed.data;
  if (new TextEncoder().encode(JSON.stringify(doc)).length > MAX_DESIGN_BYTES) return { error: "tooLarge" };
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}/design`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_design", { post, design: doc, base_revision: revision });
  if (error) {
    if (error.message === "stale_design") return { error: "stale" };
    if (error.message === "post_locked") return { error: "locked" };
    if (error.message === "post_busy") return { error: "busy" };
    if (error.message === "invalid_design") return { error: "invalid" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  // Typed text is checked like the rest of the copy.
  kickJobRunner();
  revalidatePath(`/${workspace}/campaigns/${campaign}`, "layout");
  return { ok: true, revision: data };
}

export interface PhotoChoice {
  id: string;
  description: string | null;
  url: string;
  width: number | null;
  height: number | null;
}

const searchInput = z.object({
  workspace: workspaceIdSchema,
  /** The campaign the graphic is for: its own photos are offered too. */
  campaign: z.uuid().optional(),
  query: z.string().max(200),
  page: z.number().int().min(1).max(1000),
});

/** Images from the asset library to swap into a graphic. */
export async function searchPhotos(input: unknown): Promise<{ photos: PhotoChoice[]; pageCount: number } | { error: "invalid" }> {
  const parsed = searchInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library`);
  const page = await listAssets(parsed.data.workspace, {
    query: parsed.data.query,
    kind: "image",
    page: parsed.data.page,
    campaign: parsed.data.campaign ?? null,
  });
  return {
    photos: page.assets.flatMap((asset) =>
      asset.previewUrl
        ? [{ id: asset.id, description: asset.description, url: asset.previewUrl, width: asset.width, height: asset.height }]
        : [],
    ),
    pageCount: page.pageCount,
  };
}

/** Fresh links for photos whose links ran out while the editor stayed open. */
export async function photoLinks(input: unknown): Promise<Record<string, string>> {
  const parsed = z.object({ workspace: workspaceIdSchema, ids: z.array(z.uuid()).max(20) }).safeParse(input);
  if (!parsed.success) return {};
  await requireUser(`/${parsed.data.workspace}`);
  return imageLinks(parsed.data.workspace, parsed.data.ids);
}
