import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/db/server";
import { isBlockedReason } from "@/lib/workspaces/access";
import { workspaceIdSchema, type Role } from "@/lib/validation";

export interface WorkspaceSummary {
  id: string;
  name: string;
  role: Role;
}

export const listMyWorkspaces = cache(async (): Promise<WorkspaceSummary[]> => {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspace_members")
    .select("role, workspace:workspaces!inner(id, name)")
    .eq("user_id", user.id)
    .order("created_at");
  if (error) throw new Error(`Could not list workspaces: ${error.message}`);
  return data.map((row) => ({ id: row.workspace.id, name: row.workspace.name, role: row.role }));
});

export interface WorkspaceContext {
  id: string;
  name: string;
  timezone: string;
  defaultLanguage: string;
  /** Whether new campaigns' posts wait for a person to read them before they are designed. */
  reviewWrittenPosts: boolean;
  role: Role;
  userId: string;
  userEmail: string;
}

/** The workspace in the URL, or a 404 for anyone who is not a member. */
export const getWorkspace = cache(async (id: string): Promise<WorkspaceContext> => {
  if (!workspaceIdSchema.safeParse(id).success) notFound();
  const user = await requireUser(`/${id}/dashboard`);
  const supabase = await createClient();

  const [workspace, membership] = await Promise.all([
    supabase
      .from("workspaces")
      .select("id, name, timezone, default_language, review_written_posts")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", id)
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  if (workspace.error || membership.error) {
    throw new Error("Could not load the workspace");
  }
  if (!workspace.data || !membership.data) {
    // Not a member is a 404. Access taken away (suspended, sessions ended) gets a page that says so.
    const access = await supabase.rpc("my_access", { ws: id });
    const reason = (access.data as { reason?: string } | null)?.reason;
    if (isBlockedReason(reason)) redirect(`/access/${id}`);
    notFound();
  }

  return {
    id: workspace.data.id,
    name: workspace.data.name,
    timezone: workspace.data.timezone,
    defaultLanguage: workspace.data.default_language,
    reviewWrittenPosts: workspace.data.review_written_posts,
    role: membership.data.role,
    userId: user.id,
    userEmail: user.email,
  };
});
