"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/db/server";

/** Signs one of your other devices out; it finds out at its next request. */
export async function endMySession(input: unknown): Promise<{ ok: boolean }> {
  const parsed = z.object({ session: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false };
  await requireUser("/account/sessions");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("end_my_session", { session: parsed.data.session });
  if (error) return { ok: false };
  revalidatePath("/account/sessions");
  return { ok: data === true };
}

/** Ends every session of this account, this one included, then asks for a sign-in. */
export async function signOutEverywhere() {
  await requireUser("/account/sessions");
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "global" });
  // If the other sessions could not be ended, say so rather than pretend.
  if (error) redirect("/account/sessions?error=signOutFailed");
  redirect("/login");
}
