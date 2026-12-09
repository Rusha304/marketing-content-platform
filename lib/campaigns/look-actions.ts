"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { LOOK_CHOICES } from "@/lib/campaigns/look";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

export interface LookActionState {
  ok?: boolean;
  error?: "invalid" | "notAllowed" | "invalidChoice" | "busy" | "rateLimited" | "unexpected";
}

const lookForm = z.object({
  workspace: workspaceIdSchema,
  campaign: z.uuid(),
  choice: z.enum(LOOK_CHOICES),
});

interface RpcError {
  code?: string;
  message?: string;
}

function lookFailure(error: RpcError): LookActionState {
  switch (error.message) {
    case "not_allowed":
      return { error: "notAllowed" };
    case "invalid_choice":
      return { error: "invalidChoice" };
    case "campaign_busy":
      return { error: "busy" };
    case "rate_limited":
      return { error: "rateLimited" };
  }
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

/**
 * One tap on "Happy with this look?": changes the look of every post of the
 * campaign at once (a bigger logo, another layout, shorter words, a more
 * playful feel), in the background.
 */
export async function adjustCampaignLook(_previous: LookActionState, formData: FormData): Promise<LookActionState> {
  const parsed = lookForm.safeParse({
    workspace: formData.get("workspace"),
    campaign: formData.get("campaign"),
    choice: formData.get("choice"),
  });
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, choice } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("adjust_campaign_look", { campaign, choice });
  if (error) return lookFailure(error);
  kickJobRunner();
  revalidatePath(`/${workspace}/campaigns/${campaign}`, "layout");
  return { ok: true };
}
