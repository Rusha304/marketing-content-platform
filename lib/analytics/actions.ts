"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

export interface LabelResult {
  ok?: boolean;
  error?: "notAllowed" | "invalid" | "unexpected";
}

function failure(error: { code?: string; message?: string }): LabelResult {
  if (error.message === "invalid_type" || error.code === "22P02") return { error: "invalid" };
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

const postLabel = z.object({ workspace: workspaceIdSchema, campaign: z.uuid(), post: z.uuid(), type: z.enum(CONTENT_TYPES) });

/** A person's choice of a post's content type. The classifier never replaces it. */
export async function setPostContentType(_previous: LabelResult, formData: FormData): Promise<LabelResult> {
  const parsed = postLabel.safeParse({
    workspace: formData.get("workspace"),
    campaign: formData.get("campaign"),
    post: formData.get("post"),
    type: formData.get("type"),
  });
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, post, type } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_post_content_type", { post, new_type: type });
  if (error) return failure(error);
  revalidatePath(`/${workspace}/campaigns/${campaign}`, "layout");
  return { ok: true };
}

const itemLabel = z.object({ workspace: workspaceIdSchema, item: z.uuid(), type: z.enum(CONTENT_TYPES) });

/** A person's choice of an analytics item's content type (and its post's, for the app's own posts). */
export async function setItemContentType(_previous: LabelResult, formData: FormData): Promise<LabelResult> {
  const parsed = itemLabel.safeParse({ workspace: formData.get("workspace"), item: formData.get("item"), type: formData.get("type") });
  if (!parsed.success) return { error: "invalid" };
  const { workspace, item, type } = parsed.data;
  await requireUser(`/${workspace}/analytics`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_item_content_type", { item, new_type: type });
  if (error) return failure(error);
  revalidatePath(`/${workspace}/analytics`);
  revalidatePath(`/${workspace}/strategies`, "layout");
  return { ok: true };
}

export interface SyncResult {
  ok?: boolean;
  error?: "notAllowed" | "rateLimited" | "unexpected";
}

/** "Sync now": every connected account is synced again shortly. */
export async function requestSync(workspace: string): Promise<SyncResult> {
  if (!workspaceIdSchema.safeParse(workspace).success) return { error: "unexpected" };
  await requireUser(`/${workspace}/analytics`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_analytics_sync", { ws: workspace });
  if (error) {
    if (error.message === "rate_limited") return { error: "rateLimited" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  kickJobRunner();
  return { ok: true };
}
