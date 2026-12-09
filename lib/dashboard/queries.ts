import "server-only";
import type { Channel } from "@/lib/campaigns/model";
import { createClient } from "@/lib/db/server";

export interface UpcomingPost {
  id: string;
  scheduledAt: string;
  channel: Channel;
  language: string;
  campaignId: string;
  campaignName: string;
  postId: string;
  accountName: string;
}

export interface DashboardSummary {
  inReview: number;
  /** Posts in review that this person may approve: approval rules and the own-submission rule applied. */
  toApprove: number;
  approved: number;
  openFlags: number;
  dueThisWeek: number;
  publishedLast30: number;
  sources: number;
  campaigns: number;
  activeAccounts: number;
  /** Extracted facts that wait for a person: prices, discounts, dates, and anything the checks disagreed on. */
  factsToConfirm: number;
  /** High-severity security events nobody has reviewed. Owners only: others read none through RLS. */
  highAlerts: number;
  upcoming: UpcomingPost[];
  /** Posts published per week, oldest first, for the last eight weeks (Monday-based, UTC). */
  weekly: { week: string; published: number }[];
}

const DAY = 86_400_000;

/** The Monday (UTC) that starts the week holding `date`, as YYYY-MM-DD. */
export function weekStart(date: Date): string {
  const day = (date.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

/** Counts published timestamps into the last `weeks` weeks ending with the week of `now`. */
export function bucketWeeks(timestamps: string[], now: Date, weeks = 8): { week: string; published: number }[] {
  const buckets = new Map<string, number>();
  for (let index = weeks - 1; index >= 0; index -= 1) buckets.set(weekStart(new Date(now.getTime() - index * 7 * DAY)), 0);
  for (const stamp of timestamps) {
    const key = weekStart(new Date(stamp));
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return [...buckets].map(([week, published]) => ({ week, published }));
}

/** What the dashboard shows, read through row-level security. */
export async function dashboardSummary(workspace: string): Promise<DashboardSummary> {
  const supabase = await createClient();
  const now = new Date();
  const weekAhead = new Date(now.getTime() + 7 * DAY).toISOString();
  const count = (result: { count: number | null; error: { message: string } | null }, what: string) => {
    if (result.error) throw new Error(`Could not count ${what}: ${result.error.message}`);
    return result.count ?? 0;
  };
  const posts = (status: "in_review" | "approved") =>
    supabase.from("post_variants").select("id", { count: "exact", head: true }).eq("workspace_id", workspace).eq("status", status);

  // One count per week, so a busy workspace is never cut short by a row limit.
  const weekBounds = bucketWeeks([], now).map((bucket) => {
    const start = new Date(`${bucket.week}T00:00:00Z`);
    return { week: bucket.week, from: start.toISOString(), to: new Date(start.getTime() + 7 * DAY).toISOString() };
  });
  const [mine, inReview, approved, flags, published30, sources, campaigns, accounts, upcoming, due, facts, alerts, ...weekCounts] = await Promise.all([
    supabase.rpc("posts_awaiting_my_approval", { ws: workspace }),
    posts("in_review"),
    posts("approved"),
    supabase.from("flags").select("id", { count: "exact", head: true }).eq("workspace_id", workspace).eq("status", "open"),
    supabase
      .from("scheduled_posts")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspace)
      .eq("status", "published")
      .gte("published_at", new Date(now.getTime() - 30 * DAY).toISOString()),
    supabase.from("sources").select("id", { count: "exact", head: true }).eq("workspace_id", workspace).eq("business", true),
    supabase.from("campaigns").select("id", { count: "exact", head: true }).eq("workspace_id", workspace),
    supabase.from("social_accounts_safe").select("id", { count: "exact", head: true }).eq("workspace_id", workspace).eq("status", "active"),
    supabase
      .from("scheduled_posts")
      .select("id, scheduled_at, post_variant_id, social_account_id, post_variants(channel, language, campaign_id, campaigns(name))")
      .eq("workspace_id", workspace)
      .eq("status", "scheduled")
      .gte("scheduled_at", now.toISOString())
      .lte("scheduled_at", weekAhead)
      .order("scheduled_at")
      .limit(8),
    supabase
      .from("scheduled_posts")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspace)
      .eq("status", "scheduled")
      .gte("scheduled_at", now.toISOString())
      .lte("scheduled_at", weekAhead),
    supabase.from("facts").select("id, sources!facts_source_id_fkey!inner(business)", { count: "exact", head: true }).eq("workspace_id", workspace).eq("sources.business", true).eq("status", "extracted").eq("needs_person", true),
    supabase
      .from("security_events")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspace)
      .eq("severity", "high")
      .is("acknowledged_at", null),
    ...weekBounds.map((bounds) =>
      supabase
        .from("scheduled_posts")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspace)
        .eq("status", "published")
        .gte("published_at", bounds.from)
        .lt("published_at", bounds.to),
    ),
  ]);
  if (upcoming.error) throw new Error(`Could not load the coming week: ${upcoming.error.message}`);
  const accountIds = [...new Set(upcoming.data.map((row) => row.social_account_id))];
  const names = accountIds.length
    ? await supabase.from("social_accounts_safe").select("id, display_name, handle").in("id", accountIds)
    : { data: [], error: null };
  if (names.error) throw new Error(`Could not load account names: ${names.error.message}`);
  const accountName = new Map((names.data ?? []).map((account) => [account.id, account.display_name || account.handle || ""]));

  return {
    inReview: count(inReview, "posts in review"),
    toApprove: count({ count: mine.data, error: mine.error }, "posts you may approve"),
    approved: count(approved, "approved posts"),
    openFlags: count(flags, "open items"),
    dueThisWeek: count(due, "posts due this week"),
    publishedLast30: count(published30, "published posts"),
    sources: count(sources, "sources"),
    factsToConfirm: count(facts, "facts to confirm"),
    highAlerts: count(alerts, "security alerts"),
    campaigns: count(campaigns, "campaigns"),
    activeAccounts: count(accounts, "accounts"),
    upcoming: upcoming.data.flatMap((row) => {
      const variant = row.post_variants;
      if (!variant) return [];
      return [
        {
          id: row.id,
          scheduledAt: row.scheduled_at,
          channel: variant.channel,
          language: variant.language,
          campaignId: variant.campaign_id,
          campaignName: variant.campaigns?.name ?? "",
          postId: row.post_variant_id,
          accountName: accountName.get(row.social_account_id) ?? "",
        },
      ];
    }),
    weekly: weekBounds.map((bounds, index) => ({ week: bounds.week, published: count(weekCounts[index]!, "published posts per week") })),
  };
}
