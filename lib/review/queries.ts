import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import type { FlagRow } from "@/lib/campaigns/queries";
import { createClient } from "@/lib/db/server";
import { postDesign } from "@/lib/design/queries";

export interface ReviewComment {
  id: string;
  body: string;
  authorId: string | null;
  authorEmail: string | null;
  createdAt: string;
  resolved: boolean;
}

export interface ReviewVersion {
  id: string;
  version: number;
  contentHash: string;
  createdAt: string;
  approverEmail: string | null;
  /** Images exported for this version, of how many it needs. */
  rendered: number;
}

/** Everything the review page shows for one post. */
export async function postReview(workspace: string, campaignId: string, postId: string) {
  if (!z.uuid().safeParse(campaignId).success || !z.uuid().safeParse(postId).success) notFound();
  const supabase = await createClient();
  const [campaign, post, flags, siblings, comments, versions, members, design, workspaceRow] = await Promise.all([
    supabase.from("campaigns").select("id, name, status, languages, channels").eq("workspace_id", workspace).eq("id", campaignId).maybeSingle(),
    supabase.from("post_variants").select("*").eq("workspace_id", workspace).eq("campaign_id", campaignId).eq("id", postId).maybeSingle(),
    supabase
      .from("flags")
      .select("id, post_variant_id, kind, field, detail, status, resolution_value, resolved_at")
      .eq("post_variant_id", postId)
      .order("created_at"),
    supabase.from("post_variants").select("id, channel, language, status").eq("campaign_id", campaignId).order("language").order("channel"),
    supabase.from("review_comments").select("id, body, author_id, created_at, resolved").eq("post_variant_id", postId).order("created_at"),
    supabase.from("post_versions").select("id, version, content_hash, created_at, created_by").eq("post_variant_id", postId).order("version", { ascending: false }),
    // Suspended members do not count: the database treats a workspace with one active member as solo.
    supabase.from("workspace_members").select("user_id").eq("workspace_id", workspace).eq("status", "active"),
    postDesign(workspace, campaignId, postId),
    supabase.from("workspaces").select("name").eq("id", workspace).single(),
  ]);
  for (const result of [campaign, post, flags, siblings, comments, versions, members]) {
    if (result.error) throw new Error(`Could not load the review: ${result.error.message}`);
  }
  if (!campaign.data || !post.data || !design) notFound();

  const people = [
    ...new Set([
      ...(comments.data ?? []).flatMap((comment) => (comment.author_id ? [comment.author_id] : [])),
      ...(versions.data ?? []).flatMap((version) => (version.created_by ? [version.created_by] : [])),
      ...(post.data.submitted_by ? [post.data.submitted_by] : []),
    ]),
  ];
  const [emails, rendered] = await Promise.all([
    people.length > 0 ? supabase.rpc("member_emails", { ws: workspace, users: people }) : Promise.resolve({ data: [], error: null }),
    (versions.data ?? []).length > 0
      ? supabase.from("rendered_assets").select("post_version_id").in("post_version_id", (versions.data ?? []).map((version) => version.id))
      : Promise.resolve({ data: [], error: null }),
  ]);
  const emailOf = new Map((emails.data ?? []).map((row) => [row.user_id, row.email]));
  const renderedBy = new Map<string, number>();
  for (const row of rendered.data ?? []) renderedBy.set(row.post_version_id, (renderedBy.get(row.post_version_id) ?? 0) + 1);

  return {
    campaign: campaign.data,
    post: post.data,
    flags: (flags.data ?? []) as FlagRow[],
    siblings: siblings.data ?? [],
    comments: (comments.data ?? []).map<ReviewComment>((comment) => ({
      id: comment.id,
      body: comment.body,
      authorId: comment.author_id,
      authorEmail: comment.author_id ? (emailOf.get(comment.author_id) ?? null) : null,
      createdAt: comment.created_at,
      resolved: comment.resolved,
    })),
    versions: (versions.data ?? []).map<ReviewVersion>((version) => ({
      id: version.id,
      version: version.version,
      contentHash: version.content_hash,
      createdAt: version.created_at,
      approverEmail: version.created_by ? (emailOf.get(version.created_by) ?? null) : null,
      rendered: renderedBy.get(version.id) ?? 0,
    })),
    submitterEmail: post.data.submitted_by ? (emailOf.get(post.data.submitted_by) ?? null) : null,
    memberCount: members.data?.length ?? 0,
    design,
    accountName: workspaceRow.data?.name ?? "",
  };
}


/** Which approval rules apply to a post, who may approve it, and whether the signed-in person can now. */
export async function approvalRequirements(post: string): Promise<{ rules: string[]; roles: ("owner" | "editor" | "reviewer")[]; eligible: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("approval_requirements", { post });
  // A guess here would explain the wrong thing (or hide a self-approval the server allows), so fail loudly.
  if (error || !data) throw new Error(`Could not read the approval requirements: ${error?.message ?? "no result"}`);
  const value = data as { rules?: string[]; roles?: ("owner" | "editor" | "reviewer")[]; eligible?: boolean };
  return { rules: value.rules ?? [], roles: value.roles ?? [], eligible: value.eligible === true };
}
