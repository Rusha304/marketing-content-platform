import "server-only";
import { z } from "zod";
import { ITEM_COLUMNS, toInputs } from "@/lib/analytics/inputs";
import { measure, type Measured } from "@/lib/analytics/measure";
import type { Tone } from "@/lib/analytics/taxonomy";
import { analyticsInfo } from "@/lib/channels/analytics/registry";
import { hasScopes } from "@/lib/channels/analytics";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";
import { env } from "@/lib/env";

/** A workspace's items for the board and the strategy pages: at most this many, newest first. */
export const MAX_ITEMS = 5000;

const DETAIL_COLUMNS = `${ITEM_COLUMNS}, origin, caption, permalink, content_type_source, latest_reach, latest_watch_time_sec, latest_avg_watch_sec, metrics_at`;

type ItemRow = Pick<
  Database["public"]["Tables"]["content_items"]["Row"],
  | "id"
  | "social_account_id"
  | "provider"
  | "published_at"
  | "media_kind"
  | "content_type"
  | "language"
  | "campaign_id"
  | "latest_views"
  | "latest_likes"
  | "latest_comments"
  | "latest_shares"
  | "latest_saves"
  | "origin"
  | "caption"
  | "permalink"
  | "content_type_source"
  | "latest_reach"
  | "latest_watch_time_sec"
  | "latest_avg_watch_sec"
  | "metrics_at"
>;

export interface AccountSummary {
  id: string;
  provider: Database["public"]["Enums"]["channel"];
  name: string;
  status: Database["public"]["Enums"]["account_status"];
  sync: Database["public"]["Enums"]["sync_status"] | null;
  lastSyncedAt: string | null;
  itemCount: number;
  /** Real mode only: connected without the insights permissions. */
  needsScopes: boolean;
  metrics: boolean;
}

export interface Measurements {
  measured: Measured[];
  rows: Map<string, ItemRow>;
  accounts: AccountSummary[];
  campaigns: Map<string, string>;
  /** Whether the list was cut at MAX_ITEMS. */
  truncated: boolean;
}

/** Every item of the workspace, measured against its own account, with the accounts and campaign names. */
export async function measurements(workspace: { id: string; timezone: string }, now = new Date()): Promise<Measurements> {
  const supabase = await createClient();
  const [items, accounts, syncs] = await Promise.all([
    supabase.from("content_items").select(DETAIL_COLUMNS).eq("workspace_id", workspace.id).order("published_at", { ascending: false }).limit(MAX_ITEMS + 1),
    supabase.from("social_accounts_safe").select("id, provider, display_name, handle, status, scopes, meta").eq("workspace_id", workspace.id).order("created_at"),
    supabase.from("analytics_syncs").select("social_account_id, status, last_synced_at, item_count").eq("workspace_id", workspace.id),
  ]);
  if (items.error || accounts.error || syncs.error) throw new Error("Could not load analytics");
  const rows = (items.data as unknown as ItemRow[]).slice(0, MAX_ITEMS);
  const campaignIds = [...new Set(rows.map((row) => row.campaign_id).filter((id): id is string => id !== null))];
  const campaigns = new Map<string, string>();
  const tones = new Map<string, Tone | null>();
  if (campaignIds.length) {
    const found = await supabase.from("campaigns").select("id, name, tone").eq("workspace_id", workspace.id).in("id", campaignIds);
    if (found.error) throw new Error("Could not load campaigns");
    for (const row of found.data) {
      campaigns.set(row.id, row.name);
      tones.set(row.id, row.tone);
    }
  }
  const bySync = new Map(syncs.data.map((row) => [row.social_account_id, row]));
  const mock = env().CHANNELS_MOCK;
  return {
    measured: measure(toInputs(rows, tones), now, workspace.timezone),
    rows: new Map(rows.map((row) => [row.id, row])),
    accounts: accounts.data
      .filter((row) => row.status !== "disconnected" && row.id && row.provider)
      .map((row) => {
        const info = analyticsInfo(row.provider!);
        const sync = bySync.get(row.id!);
        return {
          id: row.id!,
          provider: row.provider!,
          name: row.display_name || row.handle || "",
          status: row.status!,
          sync: sync?.status ?? null,
          lastSyncedAt: sync?.last_synced_at ?? null,
          itemCount: sync?.item_count ?? 0,
          needsScopes: !mock && info.metrics && !hasScopes(row.scopes ?? [], info.metricsScopes),
          metrics: info.metrics,
        };
      }),
    campaigns,
    truncated: (items.data?.length ?? 0) > MAX_ITEMS,
  };
}

/** One item's daily readings, oldest first. */
export async function itemHistory(workspace: string, item: string): Promise<{ day: string; views: number }[]> {
  if (!z.uuid().safeParse(item).success) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("metric_snapshots")
    .select("day, views")
    .eq("workspace_id", workspace)
    .eq("content_item_id", item)
    .not("views", "is", null)
    .order("day")
    .limit(400);
  if (error) throw new Error("Could not load the item's history");
  return data.map((row) => ({ day: row.day, views: Number(row.views) }));
}
