"use server";

import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { pulseSignature } from "@/lib/campaigns/pulse";
import { createClient } from "@/lib/db/server";
import { workspaceIdSchema } from "@/lib/validation";

const input = z.object({ workspace: workspaceIdSchema, campaign: z.uuid() });

/**
 * A small fingerprint of where a campaign's pipeline stands, so the open
 * page can look often and re-read itself only when something moved.
 */
export async function campaignPulse(workspace: string, campaign: string): Promise<{ signature: string } | null> {
  const parsed = input.safeParse({ workspace, campaign });
  if (!parsed.success) return null;
  await requireUser(`/${workspace}/campaigns/${campaign}`);
  const supabase = await createClient();
  const [row, posts] = await Promise.all([
    supabase.from("campaigns").select("status, stage").eq("workspace_id", workspace).eq("id", campaign).maybeSingle(),
    supabase
      .from("post_variants")
      .select("id, review_state, busy, checked_at, statements_checked_at, review_round")
      .eq("workspace_id", workspace)
      .eq("campaign_id", campaign),
  ]);
  // No answer rather than a partial one: a fingerprint without the posts would look like a change.
  if (!row.data || posts.error) return null;
  return { signature: pulseSignature(row.data, posts.data) };
}
