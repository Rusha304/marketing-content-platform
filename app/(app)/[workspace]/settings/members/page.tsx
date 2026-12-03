import { getTranslations } from "next-intl/server";
import { InviteForm, MemberList, PendingInvites } from "@/components/settings/members";
import { createClient } from "@/lib/db/server";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function MembersPage({ params }: PageProps<"/[workspace]/settings/members">) {
  const workspace = await getWorkspace((await params).workspace);
  const isOwner = workspace.role === "owner";
  const supabase = await createClient();
  const t = await getTranslations("members");

  const [members, invites] = await Promise.all([
    supabase.rpc("list_workspace_members", { ws: workspace.id }),
    isOwner
      ? supabase
          .from("workspace_invitations")
          .select("id, email, role, expires_at")
          .eq("workspace_id", workspace.id)
          .is("accepted_at", null)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (members.error || invites.error) throw new Error("Could not load members");

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <p className="text-muted-foreground">{t("description")}</p>
        {!isOwner && <p className="text-sm text-muted-foreground">{t("ownerOnly")}</p>}
        <MemberList
          workspace={workspace.id}
          canManage={isOwner}
          timeZone={workspace.timezone}
          members={members.data.map((member) => ({
            id: member.id,
            email: member.email,
            role: member.role,
            isYou: member.user_id === workspace.userId,
            suspended: member.status === "suspended",
            suspendedAt: member.suspended_at,
            suspendedReason: member.suspended_reason,
            lastSignInAt: member.last_sign_in_at,
          }))}
        />
      </section>
      {isOwner && (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-medium">{t("inviteTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("inviteDescription")}</p>
            <InviteForm workspace={workspace.id} />
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-medium">{t("pendingTitle")}</h2>
            <PendingInvites
              workspace={workspace.id}
              invites={invites.data.map((invite) => ({
                id: invite.id,
                email: invite.email,
                role: invite.role,
                expiresAt: invite.expires_at,
              }))}
            />
          </section>
        </>
      )}
    </div>
  );
}
