import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CampaignForm } from "@/components/campaigns/campaign-form";
import { factSources, generationQuota } from "@/lib/campaigns/queries";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function NewCampaignPage({ params }: PageProps<"/[workspace]/campaigns/new">) {
  const workspace = await getWorkspace((await params).workspace);
  const [sources, quota, t] = await Promise.all([factSources(workspace.id), generationQuota(workspace.id), getTranslations("campaigns")]);
  return (
    <>
      <Link
        href={`/${workspace.id}/campaigns`}
        className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {t("page.back")}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("form.title")}</h1>
        <p className="text-sm text-muted-foreground tabular-nums" data-testid="quota">
          {t("quota", { left: quota.left, limit: quota.limit })}
        </p>
      </div>
      {workspace.role === "reviewer" ? (
        <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
      ) : (
        <CampaignForm
          workspace={workspace.id}
          defaultLanguage={workspace.defaultLanguage}
          sources={sources.map((source) => ({ id: source.id, title: source.title, url: source.url, factCount: source.factCount }))}
        />
      )}
    </>
  );
}
