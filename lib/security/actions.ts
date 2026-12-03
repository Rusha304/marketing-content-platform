"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

export type SecurityActionResult = { ok: true; released?: number } | { ok: false; error: "notAllowed" | "unexpected" | "invalid" };

const eventInput = z.object({ workspace: workspaceIdSchema, event: z.uuid() });
const sourceInput = z.object({ workspace: workspaceIdSchema, source: z.uuid() });

export async function acknowledgeEvent(input: unknown): Promise<SecurityActionResult> {
  const parsed = eventInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/security`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("acknowledge_security_event", { event: parsed.data.event });
  if (error) return { ok: false, error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  revalidatePath(`/${parsed.data.workspace}/security`);
  return { ok: true };
}

/** An owner has read the held-back text and lets the AI use it. */
export async function releaseQuarantine(input: unknown): Promise<SecurityActionResult> {
  const parsed = sourceInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library/${parsed.data.source}`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("release_quarantine", { source: parsed.data.source });
  if (error) return { ok: false, error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/security`);
  revalidatePath(`/${parsed.data.workspace}/library/${parsed.data.source}`);
  return { ok: true, released: data ?? 0 };
}
