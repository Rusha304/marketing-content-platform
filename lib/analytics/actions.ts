"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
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
