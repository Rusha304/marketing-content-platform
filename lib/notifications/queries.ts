import "server-only";
import { cache } from "react";
import { getUser, requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";
import { workspaceIdSchema } from "@/lib/validation";

type Enums = Database["public"]["Enums"];
export type NotificationKind = Enums["notification_kind"];

export const NOTIFICATION_PAGE_SIZE = 20;

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  read: boolean;
  createdAt: string;
  /** Null when the person who acted has left the workspace. */
  actorEmail: string | null;
  post: { id: string; channel: Enums["channel"]; language: string } | null;
  campaign: { id: string; name: string } | null;
  /** For a security alert: what happened (owners only can read it). */
  security: { kind: Enums["security_event_kind"] } | null;
}

export interface NotificationPage {
  items: NotificationItem[];
  total: number;
  /** The page shown, from 1; a page past the end shows the last one. */
  page: number;
  pageCount: number;
}

/** How many unread notifications the signed-in person has in the workspace. Cached per request (layout and page both ask). */
export const unreadCount = cache(async (workspace: string): Promise<number> => {
  const user = await getUser();
  // The layout asks before it knows the workspace is real; getWorkspace answers that one.
  if (!user || !workspaceIdSchema.safeParse(workspace).success) return 0;
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspace)
    .eq("user_id", user.id)
    .is("read_at", null);
  // The count sits in the header of every workspace page, so a failure here
  // must not take the page down with it.
  if (error) {
    console.error("Could not count notifications:", error.code, error.message);
    return 0;
  }
  return count ?? 0;
});

const unique = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => value !== null))];

/** One page of the signed-in person's notifications in the workspace, newest first. */
export async function listNotifications(workspace: string, requestedPage = 1): Promise<NotificationPage> {
  const user = await requireUser(`/${workspace}/notifications`);
  const supabase = await createClient();
  const counted = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspace)
    .eq("user_id", user.id);
  if (counted.error) throw new Error(`Could not count notifications: ${counted.error.message}`);
  const total = counted.count ?? 0;
  const size = NOTIFICATION_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);

  const { data, error } = await supabase
    .from("notifications")
    .select("id, kind, read_at, created_at, actor_id, campaign_id, post_variant_id, security_event_id")
    .eq("workspace_id", workspace)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .order("id")
    .range((page - 1) * size, page * size - 1);
  if (error) throw new Error(`Could not load notifications: ${error.message}`);

  // Campaigns have no foreign key from notifications to embed through, and
  // emails live outside the public schema, so each is one lookup per page.
  const postIds = unique(data.map((row) => row.post_variant_id));
  const campaignIds = unique(data.map((row) => row.campaign_id));
  const actorIds = unique(data.map((row) => row.actor_id));
  const eventIds = unique(data.map((row) => row.security_event_id));
  const [posts, campaigns, emails, events] = await Promise.all([
    postIds.length > 0
      ? supabase.from("post_variants").select("id, channel, language").eq("workspace_id", workspace).in("id", postIds)
      : null,
    campaignIds.length > 0
      ? supabase.from("campaigns").select("id, name").eq("workspace_id", workspace).in("id", campaignIds)
      : null,
    actorIds.length > 0 ? supabase.rpc("member_emails", { ws: workspace, users: actorIds }) : null,
    eventIds.length > 0 ? supabase.from("security_events").select("id, kind").eq("workspace_id", workspace).in("id", eventIds) : null,
  ]);
  if (posts?.error || campaigns?.error || emails?.error) throw new Error("Could not load notification details");

  const postById = new Map((posts?.data ?? []).map((post) => [post.id, post]));
  const campaignById = new Map((campaigns?.data ?? []).map((campaign) => [campaign.id, campaign]));
  const emailById = new Map((emails?.data ?? []).map((row) => [row.user_id, row.email]));
  const eventById = new Map((events?.data ?? []).map((event) => [event.id, event]));

  return {
    items: data.map((row) => ({
      id: row.id,
      kind: row.kind,
      read: row.read_at !== null,
      createdAt: row.created_at,
      actorEmail: (row.actor_id && emailById.get(row.actor_id)) || null,
      post: (row.post_variant_id && postById.get(row.post_variant_id)) || null,
      campaign: (row.campaign_id && campaignById.get(row.campaign_id)) || null,
      security: row.security_event_id && eventById.has(row.security_event_id) ? { kind: eventById.get(row.security_event_id)!.kind } : null,
    })),
    total,
    page,
    pageCount,
  };
}
