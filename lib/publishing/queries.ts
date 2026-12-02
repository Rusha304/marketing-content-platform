import "server-only";
import type { Channel } from "@/lib/campaigns/model";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";

export interface ScheduleItem {
  id: string;
  accountId: string;
  accountName: string;
  scheduledAt: string;
  status: "scheduled" | "publishing" | "published" | "failed" | "cancelled" | "needs_attention";
  permalink: string | null;
  lastError: string | null;
  /** Why it stopped, as a code the interface words in the reader's language. */
  errorCode: string | null;
  current: boolean;
}

/** A post's accounts, schedules and approved images, for its review page. */
export async function postPublishing(workspace: string, post: string, channel: Channel, approvedVersion: string | null) {
  const supabase = await createClient();
  const [accounts, schedules, images] = await Promise.all([
    supabase
      .from("social_accounts_safe")
      .select("id, display_name, handle, status")
      .eq("workspace_id", workspace)
      .eq("provider", channel)
      .neq("status", "disconnected")
      .order("created_at"),
    supabase
      .from("scheduled_posts")
      .select("id, social_account_id, scheduled_at, status, permalink, last_error, error_code, post_version_id")
      .eq("post_variant_id", post)
      .order("scheduled_at", { ascending: false }),
    approvedVersion
      ? supabase.from("rendered_assets").select("slide_index, ratio, storage_path").eq("post_version_id", approvedVersion).order("slide_index")
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [accounts, schedules, images]) if (result.error) throw new Error(`Could not load publishing: ${result.error.message}`);
  const names = new Map((accounts.data ?? []).map((account) => [account.id, account.display_name || account.handle || ""]));
  const base = `${env().NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/renders/`;
  return {
    accounts: (accounts.data ?? []).map((account) => ({
      id: account.id!,
      name: account.display_name || account.handle || "",
      active: account.status === "active",
    })),
    schedules: (schedules.data ?? []).map<ScheduleItem>((row) => ({
      id: row.id,
      accountId: row.social_account_id,
      accountName: names.get(row.social_account_id) ?? "",
      scheduledAt: row.scheduled_at,
      status: row.status,
      permalink: row.permalink,
      lastError: row.last_error,
      errorCode: row.error_code,
      current: row.post_version_id === approvedVersion,
    })),
    images: (images.data ?? []).map((image) => ({ slide: image.slide_index, ratio: image.ratio, url: `${base}${image.storage_path}` })),
  };
}
