"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { workspaceIdSchema } from "@/lib/validation";

export interface MarkReadState {
  ok?: boolean;
  error?: "invalid" | "notAllowed" | "unexpected";
}

const markInput = z.object({
  workspace: workspaceIdSchema,
  ids: z.array(z.uuid()).min(1).max(100).nullable(),
});

/** Marks the signed-in person's notifications in a workspace read: the given ones, or all of them (null). */
export async function markNotificationsRead(input: { workspace: string; ids: string[] | null }): Promise<MarkReadState> {
  const parsed = markInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, ids } = parsed.data;
  await requireUser(`/${workspace}/notifications`);
  const supabase = await createClient();
  // The generated type says string[], but the function takes null as "all of them".
  const { error } = await supabase.rpc("mark_notifications_read", { ws: workspace, ids: ids as string[] });
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  // The unread count is in the workspace header, so every page under it is stale.
  revalidatePath(`/${workspace}`, "layout");
  return { ok: true };
}
