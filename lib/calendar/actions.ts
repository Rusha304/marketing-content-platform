"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { workspaceIdSchema } from "@/lib/validation";

export interface RescheduleResult {
  ok?: boolean;
  error?: "notScheduled" | "invalidTime" | "inThePast" | "notAllowed" | "invalid" | "unexpected";
}

const rescheduleInput = z.object({
  workspace: workspaceIdSchema,
  scheduled: z.uuid(),
  at: z.iso.datetime({ offset: true }),
});

function failure(error: { code?: string; message?: string }): RescheduleResult {
  switch (error.message) {
    case "not_scheduled":
      return { error: "notScheduled" };
    case "invalid_time":
      return { error: "invalidTime" };
    case "not_allowed":
      return { error: "notAllowed" };
  }
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

/** Moves a post that is still waiting to another time. */
export async function reschedule(input: unknown): Promise<RescheduleResult> {
  const parsed = rescheduleInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, scheduled } = parsed.data;
  await requireUser(`/${workspace}/calendar`);
  const at = new Date(parsed.data.at);
  // The database reads a past time as "publish now"; a drop on an earlier day is far more likely a slip.
  if (at.getTime() <= Date.now()) return { error: "inThePast" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reschedule_post", { scheduled, publish_at: at.toISOString() });
  if (error) return failure(error);
  revalidatePath(`/${workspace}/calendar`);
  return { ok: true };
}
