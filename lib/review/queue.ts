import "server-only";
import type { Channel } from "@/lib/campaigns/model";
import { createClient } from "@/lib/db/server";
import { campaignDesigns, type DesignLook, type DesignPost, type PostDesign } from "@/lib/design/queries";
import { approvalRequirements } from "@/lib/review/queries";
import type { MemberRole, PostStatus } from "@/lib/review/steps";

/** The Review page's tabs, in order, with the post statuses each one holds. */
export const REVIEW_TABS = {
  waiting: ["in_review"],
  changes: ["changes_requested"],
  approved: ["approved"],
  // Failed posts were scheduled and did not go out; they belong with the rest of the schedule.
  done: ["scheduled", "publishing", "published", "failed"],
} as const satisfies Record<string, readonly PostStatus[]>;

export type ReviewTab = keyof typeof REVIEW_TABS;
export const TAB_KEYS = Object.keys(REVIEW_TABS) as ReviewTab[];

/** Rows a tab shows at once; the newest first. */
export const QUEUE_LIMIT = 50;

export interface QueueRow {
  id: string;
  campaignId: string;
  campaignName: string;
  channel: Channel;
  language: string;
  contentType: string | null;
  status: PostStatus;
  busy: boolean;
  checked: boolean;
  submittedBy: string | null;
  submitterEmail: string | null;
  submittedAt: string | null;
  updatedAt: string;
  openFlags: number;
  approval: { rules: string[]; roles: MemberRole[]; eligible: boolean };
  graphic: { post: DesignPost; design: PostDesign } | null;
}

export interface ReviewQueue {
  tab: ReviewTab;
  counts: Record<ReviewTab, number>;
  rows: QueueRow[];
  memberCount: number;
  images: Record<string, string>;
  look: DesignLook | null;
}

const NO_APPROVAL = { rules: [], roles: [], eligible: false };

/**
 * The posts on one tab of the Review page, read through row-level security.
 * Editors see the posts they submitted; owners and reviewers see the whole workspace.
 */
export async function reviewQueue(workspace: string, viewer: { id: string; role: MemberRole }, tab: ReviewTab): Promise<ReviewQueue> {
  const supabase = await createClient();
  const mineOnly = viewer.role === "editor";
  const scoped = <T extends { eq: (column: "submitted_by", value: string) => T }>(query: T) => (mineOnly ? query.eq("submitted_by", viewer.id) : query);

  const [rows, members, ...counts] = await Promise.all([
    scoped(
      supabase
        .from("post_variants")
        .select("id, campaign_id, channel, language, content_type, status, busy, checked_at, submitted_by, submitted_at, updated_at, campaigns(name)")
        .eq("workspace_id", workspace)
        .in("status", [...REVIEW_TABS[tab]]),
    )
      .order("updated_at", { ascending: false })
      .limit(QUEUE_LIMIT),
    supabase.from("workspace_members").select("user_id").eq("workspace_id", workspace).eq("status", "active"),
    ...TAB_KEYS.map((key) =>
      scoped(
        supabase
          .from("post_variants")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspace)
          .in("status", [...REVIEW_TABS[key]]),
      ),
    ),
  ]);
  if (rows.error) throw new Error(`Could not load posts to review: ${rows.error.message}`);
  if (members.error) throw new Error(`Could not count members: ${members.error.message}`);
  const tabCounts = Object.fromEntries(
    TAB_KEYS.map((key, index) => {
      const result = counts[index]!;
      if (result.error) throw new Error(`Could not count posts: ${result.error.message}`);
      return [key, result.count ?? 0];
    }),
  ) as Record<ReviewTab, number>;

  const ids = rows.data.map((row) => row.id);
  const submitters = [...new Set(rows.data.flatMap((row) => (row.submitted_by ? [row.submitted_by] : [])))];
  const campaigns = [...new Set(rows.data.map((row) => row.campaign_id))];
  const [flags, emails, approvals, designs] = await Promise.all([
    ids.length > 0
      ? supabase.from("flags").select("post_variant_id").eq("status", "open").in("post_variant_id", ids)
      : Promise.resolve({ data: [], error: null }),
    submitters.length > 0 ? supabase.rpc("member_emails", { ws: workspace, users: submitters }) : Promise.resolve({ data: [], error: null }),
    // Who may approve is the database's call (approval rules, nobody approving their own post).
    Promise.all(rows.data.map((row) => (row.status === "in_review" ? approvalRequirements(row.id) : Promise.resolve(NO_APPROVAL)))),
    Promise.all(campaigns.map((campaign) => campaignDesigns(workspace, campaign))),
  ]);
  if (flags.error) throw new Error(`Could not count open items: ${flags.error.message}`);

  const openByPost = new Map<string, number>();
  for (const flag of flags.data ?? []) openByPost.set(flag.post_variant_id, (openByPost.get(flag.post_variant_id) ?? 0) + 1);
  const emailOf = new Map((emails.data ?? []).map((row) => [row.user_id, row.email]));
  const graphicOf = new Map(designs.flatMap((set) => set.entries.map((entry) => [entry.post.id, entry] as const)));
  // Colours, fonts and logo are the workspace's, the same in every set. Focal
  // points are read per campaign for its own images, so every campaign's are
  // kept (by asset id) and each thumbnail crops as its post page does.
  const look: DesignLook | null = designs[0]
    ? {
        ...designs[0].look,
        focus: Object.assign({}, ...designs.map((set) => set.look.focus)) as NonNullable<DesignLook["focus"]>,
        cutouts: Object.assign({}, ...designs.map((set) => set.look.cutouts)) as NonNullable<DesignLook["cutouts"]>,
        backdrops: Object.assign({}, ...designs.map((set) => set.look.backdrops)) as NonNullable<DesignLook["backdrops"]>,
      }
    : null;

  return {
    tab,
    counts: tabCounts,
    memberCount: members.data.length,
    images: Object.assign({}, ...designs.map((set) => set.images)) as Record<string, string>,
    look,
    rows: rows.data.map<QueueRow>((row, index) => {
      const campaign = row.campaigns as { name: string } | { name: string }[] | null;
      return {
        id: row.id,
        campaignId: row.campaign_id,
        campaignName: (Array.isArray(campaign) ? campaign[0]?.name : campaign?.name) ?? "",
        channel: row.channel,
        language: row.language,
        contentType: row.content_type,
        status: row.status,
        busy: row.busy,
        checked: row.checked_at !== null,
        submittedBy: row.submitted_by,
        submitterEmail: row.submitted_by ? (emailOf.get(row.submitted_by) ?? null) : null,
        submittedAt: row.submitted_at,
        updatedAt: row.updated_at,
        openFlags: openByPost.get(row.id) ?? 0,
        approval: approvals[index] ?? NO_APPROVAL,
        graphic: graphicOf.get(row.id) ?? null,
      };
    }),
  };
}

/** Posts waiting for the signed-in member's approval, for the sidebar. Editors approve nothing, so they get none. */
export async function awaitingMyApproval(workspace: string, role: MemberRole): Promise<number> {
  if (role === "editor") return 0;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("posts_awaiting_my_approval", { ws: workspace });
  // A count is a hint; the page itself is the source of truth, so a failure just hides the badge.
  return error ? 0 : (data ?? 0);
}
