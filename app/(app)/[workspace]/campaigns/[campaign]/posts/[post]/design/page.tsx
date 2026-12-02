import { notFound } from "next/navigation";
import { z } from "zod";
import { DesignEditor } from "@/components/design/editor/design-editor";
import { createClient } from "@/lib/db/server";
import { postDesign } from "@/lib/design/queries";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function DesignPage({ params }: PageProps<"/[workspace]/campaigns/[campaign]/posts/[post]/design">) {
  const { workspace: workspaceId, campaign, post: postId } = await params;
  if (!z.uuid().safeParse(campaign).success || !z.uuid().safeParse(postId).success) notFound();
  const workspace = await getWorkspace(workspaceId);
  const supabase = await createClient();
  const [loaded, campaignRow] = await Promise.all([
    postDesign(workspace.id, campaign, postId),
    supabase.from("campaigns").select("name").eq("workspace_id", workspace.id).eq("id", campaign).maybeSingle(),
  ]);
  if (!loaded || !campaignRow.data) notFound();

  const canEdit = workspace.role !== "reviewer";
  const notice = !canEdit
    ? "readOnly"
    : !["draft", "changes_requested"].includes(loaded.post.status)
      ? "locked"
      : loaded.post.busy
        ? "busy"
        : null;

  return (
    <DesignEditor
      workspace={workspace.id}
      campaign={campaign}
      campaignName={campaignRow.data.name}
      post={loaded.post}
      design={loaded.design}
      photoUrls={loaded.images}
      look={loaded.look}
      canEdit={canEdit}
      notice={notice}
    />
  );
}
