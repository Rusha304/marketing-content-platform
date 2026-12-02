import "server-only";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";

type Enums = Database["public"]["Enums"];
export type Channel = Enums["channel"];
export type ScheduleStatus = Enums["schedule_status"];
export type PostStatus = Enums["post_status"];

export const CHANNELS = ["bluesky", "linkedin", "instagram", "facebook"] as const satisfies readonly Channel[];
export const SCHEDULE_STATUSES = [
  "scheduled",
  "publishing",
  "published",
  "failed",
  "needs_attention",
  "cancelled",
] as const satisfies readonly ScheduleStatus[];

export interface CalendarFilters {
  campaign?: string;
  channel?: Channel;
  status?: ScheduleStatus;
}

export interface CalendarEntry {
  id: string;
  scheduledAt: string;
  status: ScheduleStatus;
  permalink: string | null;
  lastError: string | null;
  publishedAt: string | null;
  post: { id: string; channel: Channel; language: string; status: PostStatus; campaignId: string };
  campaignName: string;
  account: { displayName: string; handle: string | null; provider: Channel } | null;
}

/** A month holds a few hundred posts at most; more than this is cut off and said so. */
export const ENTRY_LIMIT = 500;

/** Scheduled posts between two instants (from inclusive, to exclusive), oldest first. */
export async function calendarEntries(
  workspace: string,
  range: { from: Date; to: Date },
  filters: CalendarFilters = {},
): Promise<{ entries: CalendarEntry[]; truncated: boolean }> {
  const supabase = await createClient();
  let query = supabase
    .from("scheduled_posts")
    .select(
      "id, scheduled_at, status, permalink, last_error, published_at, post:post_variants!inner(id, channel, language, status, campaign_id, campaign:campaigns(name)), account:social_accounts_safe(display_name, handle, provider)",
    )
    .eq("workspace_id", workspace)
    .gte("scheduled_at", range.from.toISOString())
    .lt("scheduled_at", range.to.toISOString());
  if (filters.campaign) query = query.eq("post.campaign_id", filters.campaign);
  if (filters.channel) query = query.eq("post.channel", filters.channel);
  // Cancelled posts are left out unless asked for: they would crowd the days they no longer use.
  query = filters.status ? query.eq("status", filters.status) : query.neq("status", "cancelled");
  const { data, error } = await query.order("scheduled_at").order("id").limit(ENTRY_LIMIT + 1);
  if (error) throw new Error(`Could not load the calendar: ${error.message}`);
  const entries = data.slice(0, ENTRY_LIMIT).flatMap<CalendarEntry>((row) => {
    if (!row.post) return [];
    return [
      {
        id: row.id,
        scheduledAt: row.scheduled_at,
        status: row.status,
        permalink: row.permalink,
        lastError: row.last_error,
        publishedAt: row.published_at,
        post: {
          id: row.post.id,
          channel: row.post.channel,
          language: row.post.language,
          status: row.post.status,
          campaignId: row.post.campaign_id,
        },
        campaignName: row.post.campaign?.name ?? "",
        account: row.account
          ? { displayName: row.account.display_name, handle: row.account.handle, provider: row.account.provider }
          : null,
      },
    ];
  });
  return { entries, truncated: data.length > ENTRY_LIMIT };
}

/** The workspace's campaigns, for the calendar's filter. */
export async function calendarCampaigns(workspace: string): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("campaigns")
    .select("id, name")
    .eq("workspace_id", workspace)
    .order("name")
    .limit(200);
  if (error) throw new Error(`Could not load campaigns: ${error.message}`);
  return data;
}
