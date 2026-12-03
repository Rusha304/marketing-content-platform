import { getTranslations } from "next-intl/server";
import { ApprovalRules } from "@/components/settings/approval-rules";
import { listApprovalRules } from "@/lib/approvals/queries";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function ApprovalRulesPage({ params }: PageProps<"/[workspace]/settings/approvals">) {
  const workspace = await getWorkspace((await params).workspace);
  const [t, rules] = await Promise.all([getTranslations("approvals"), listApprovalRules(workspace.id)]);
  return (
    <section aria-labelledby="approvals-title" className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="approvals-title" className="text-lg font-medium">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
        {workspace.role !== "owner" && <p className="text-sm text-muted-foreground">{t("ownersEdit")}</p>}
      </div>
      <ApprovalRules workspace={workspace.id} rules={rules} canEdit={workspace.role === "owner"} />
    </section>
  );
}
