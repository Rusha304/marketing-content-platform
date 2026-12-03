import "server-only";
import { CHANNELS, type Channel } from "@/lib/campaigns/model";
import { createClient } from "@/lib/db/server";
import type { Json } from "@/lib/db/types";
import { ROLES, type Role } from "@/lib/validation";

export const ACTIVITY_PAGE_SIZE = 50;

/**
 * Audit actions with their own sentence, mapped to a message key (keys cannot
 * hold dots). Anything else reads as a generic entry.
 */
const SENTENCE_KEYS = {
  "workspace.created": "workspace_created",
  "member.invited": "member_invited",
  "invitation.revoked": "invitation_revoked",
  "member.joined": "member_joined",
  "member.role_changed": "member_role_changed",
  "member.removed": "member_removed",
  "brand_kit.updated": "brand_kit_updated",
  "post.approved": "post_approved",
  "post.reopened": "post_reopened",
  "post.scheduled": "post_scheduled",
  "post.rescheduled": "post_rescheduled",
  "post.cancelled": "post_cancelled",
  "post.publish_retried": "post_publish_retried",
  "post.published": "post_published",
  "account.connected": "account_connected",
  "account.disconnected": "account_disconnected",
  "post.self_approved": "post_self_approved",
  "approval_rule.saved": "approval_rule_saved",
  "approval_rule.deleted": "approval_rule_deleted",
  "source.quarantine_released": "source_quarantine_released",
  "member.suspended": "member_suspended",
  "member.reinstated": "member_reinstated",
  "member.sessions_ended": "member_sessions_ended",
  "post.content_type_set": "post_content_type_set",
  "content.content_type_set": "content_type_set",
  "experiment.started": "experiment_started",
  "experiment.ended": "experiment_ended",
  "strategy.saved": "strategy_saved",
  "strategy.deleted": "strategy_deleted",
  "recommendation.dismissed": "recommendation_dismissed",
} as const;

export type ActivitySentence = (typeof SENTENCE_KEYS)[keyof typeof SENTENCE_KEYS];

export const BRAND_PARTS = ["logo", "colors", "fonts", "voice_notes"] as const;
export type BrandPart = (typeof BRAND_PARTS)[number];

/** Who did it: a current member, someone who has left, or the app itself. */
export type ActivityActor = { kind: "member"; email: string } | { kind: "former" } | { kind: "system" };

export interface ActivityEntry {
  id: string;
  action: string;
  /** Null for an action this page has no sentence for. */
  sentence: ActivitySentence | null;
  createdAt: string;
  actor: ActivityActor;
  /** Invited or revoked address. */
  email: string | null;
  role: Role | null;
  fromRole: Role | null;
  /** The member a role change or removal was about, while they are still a member. */
  targetEmail: string | null;
  provider: Channel | null;
  accountName: string | null;
  /** When a scheduled post is due. */
  at: string | null;
  reason: string | null;
  brandParts: BrandPart[];
  /** The post the entry is about, when it can still be found. */
  post: { id: string; channel: Channel; campaignId: string; campaignName: string | null } | null;
}

export interface ActivityPage {
  items: ActivityEntry[];
  total: number;
  /** The page shown, from 1; a page past the end shows the last one. */
  page: number;
  pageCount: number;
}

type Data = Record<string, Json | undefined>;

const asData = (value: Json): Data =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
const text = (value: Json | undefined) => (typeof value === "string" && value.trim() !== "" ? value : null);
const oneOf = <T extends string>(values: readonly T[], value: Json | undefined): T | null =>
  typeof value === "string" && (values as readonly string[]).includes(value) ? (value as T) : null;
const unique = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => value !== null))];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (value: Json | undefined) => (typeof value === "string" && UUID.test(value) ? value : null);

function sentenceFor(action: string): ActivitySentence | null {
  return Object.hasOwn(SENTENCE_KEYS, action) ? SENTENCE_KEYS[action as keyof typeof SENTENCE_KEYS] : null;
}

/**
 * One page of the workspace's audit log, newest first. Only owners can read
 * the log (row-level security); for anyone else it is empty.
 */
export async function listActivity(workspace: string, requestedPage = 1): Promise<ActivityPage> {
  const supabase = await createClient();
  const counted = await supabase
    .from("audit_log")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspace);
  if (counted.error) throw new Error(`Could not count activity: ${counted.error.message}`);
  const total = counted.count ?? 0;
  const size = ACTIVITY_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);

  // Entries written in one transaction share a time, so id keeps the order stable across pages.
  const { data: rows, error } = await supabase
    .from("audit_log")
    .select("id, actor_id, action, entity, entity_id, data, created_at")
    .eq("workspace_id", workspace)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * size, page * size - 1);
  if (error) throw new Error(`Could not load activity: ${error.message}`);

  const entries = rows.map((row) => ({ row, data: asData(row.data) }));

  // Only "scheduled" entries name their post; the others point at the scheduled row.
  const scheduledIds = unique(
    entries.filter(({ row, data }) => row.entity === "scheduled_post" && !uuid(data.post)).map(({ row }) => row.entity_id),
  );
  const memberIds = unique(
    entries.filter(({ row }) => row.action === "member.role_changed").map(({ row }) => row.entity_id),
  );
  const [scheduled, members] = await Promise.all([
    scheduledIds.length > 0
      ? supabase.from("scheduled_posts").select("id, post_variant_id").eq("workspace_id", workspace).in("id", scheduledIds)
      : null,
    memberIds.length > 0
      ? supabase.from("workspace_members").select("id, user_id").eq("workspace_id", workspace).in("id", memberIds)
      : null,
  ]);
  if (scheduled?.error || members?.error) throw new Error("Could not load activity details");
  const postOfScheduled = new Map((scheduled?.data ?? []).map((row) => [row.id, row.post_variant_id]));
  const userOfMember = new Map((members?.data ?? []).map((row) => [row.id, row.user_id]));

  const postIdOf = ({ row, data }: (typeof entries)[number]) => {
    if (row.entity === "post_variant") return row.entity_id;
    if (row.entity === "scheduled_post") return uuid(data.post) ?? (row.entity_id && postOfScheduled.get(row.entity_id)) ?? null;
    return null;
  };
  const targetUserOf = ({ row, data }: (typeof entries)[number]) => {
    if (row.action === "member.role_changed") return (row.entity_id && userOfMember.get(row.entity_id)) || null;
    if (["member.removed", "member.suspended", "member.reinstated", "member.sessions_ended"].includes(row.action)) return uuid(data.user_id);
    return null;
  };

  const postIds = unique(entries.map(postIdOf));
  const userIds = unique([...entries.map(({ row }) => row.actor_id), ...entries.map(targetUserOf)]);
  // Emails live outside the public schema, so they come from a function that answers for current members only.
  const [posts, emails] = await Promise.all([
    postIds.length > 0
      ? supabase
          .from("post_variants")
          .select("id, channel, campaign_id, campaign:campaigns(name)")
          .eq("workspace_id", workspace)
          .in("id", postIds)
      : null,
    userIds.length > 0 ? supabase.rpc("member_emails", { ws: workspace, users: userIds }) : null,
  ]);
  if (posts?.error || emails?.error) throw new Error("Could not load activity details");
  const postById = new Map((posts?.data ?? []).map((post) => [post.id, post]));
  const emailById = new Map((emails?.data ?? []).map((row) => [row.user_id, row.email]));

  return {
    items: entries.map((entry) => {
      const { row, data } = entry;
      const actorEmail = row.actor_id ? emailById.get(row.actor_id) : undefined;
      const target = targetUserOf(entry);
      const postId = postIdOf(entry);
      const post = postId ? postById.get(postId) : undefined;
      const changed = Array.isArray(data.changed) ? data.changed : [];
      return {
        id: row.id,
        action: row.action,
        sentence: sentenceFor(row.action),
        createdAt: row.created_at,
        actor: actorEmail
          ? { kind: "member", email: actorEmail }
          : row.actor_id
            ? { kind: "former" }
            : { kind: "system" },
        email: text(data.email),
        role: oneOf(ROLES, row.action === "member.role_changed" ? data.to : data.role),
        fromRole: row.action === "member.role_changed" ? oneOf(ROLES, data.from) : null,
        targetEmail: (target && emailById.get(target)) || null,
        provider: oneOf(CHANNELS, data.provider),
        accountName: text(data.name),
        at: text(data.at),
        reason: text(data.reason),
        brandParts: BRAND_PARTS.filter((part) => changed.includes(part)),
        post: post
          ? { id: post.id, channel: post.channel, campaignId: post.campaign_id, campaignName: post.campaign?.name ?? null }
          : null,
      };
    }),
    total,
    page,
    pageCount,
  };
}
