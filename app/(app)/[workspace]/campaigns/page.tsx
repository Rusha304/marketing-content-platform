import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { CampaignStatus } from "@/components/campaigns/campaign-status";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { buttonVariants } from "@/components/ui/button";
import { generationQuota, listCampaigns } from "@/lib/campaigns/queries";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function CampaignsPage({ params }: PageProps<"/[workspace]/campaigns">) {
  const workspace = await getWorkspace((await params).workspace);
  const [campaigns, quota, t, format] = await Promise.all([
    listCampaigns(workspace.id),
    generationQuota(workspace.id),
    getTranslations("campaigns"),
    getFormatter(),
  ]);
  const canEdit = workspace.role !== "reviewer";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
          <p className="text-muted-foreground">{t("description")}</p>
        </div>
        {canEdit && (
          <Link href={`/${workspace.id}/campaigns/new`} className={buttonVariants()}>
            {t("new")}
          </Link>
        )}
      </div>
      <p className="text-sm text-muted-foreground tabular-nums" data-testid="quota">
        {t("quota", { left: quota.left, limit: quota.limit })}
      </p>
      {!canEdit && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}
      <AutoRefresh active={campaigns.some((campaign) => campaign.status === "generating")} />

      {campaigns.length === 0 ? (
        <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed p-6">
          <p className="font-medium">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm" data-testid="campaign-table">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">{t("columns.name")}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t("columns.status")}</th>
                <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">{t("columns.languages")}</th>
                <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">{t("columns.channels")}</th>
                <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">{t("columns.created")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {campaigns.map((campaign) => (
                <tr key={campaign.id} data-testid="campaign-row">
                  <td className="max-w-80 px-3 py-2">
                    <Link
                      href={`/${workspace.id}/campaigns/${campaign.id}`}
                      className="line-clamp-2 font-medium underline-offset-4 hover:underline [overflow-wrap:anywhere]"
                    >
                      {campaign.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <CampaignStatus status={campaign.status} stage={campaign.stage} />
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">{campaign.languages.join(", ")}</td>
                  <td className="hidden px-3 py-2 md:table-cell">
                    {campaign.channels.map((channel) => t(`channels.${channel}`)).join(", ")}
                  </td>
                  <td className="hidden px-3 py-2 whitespace-nowrap text-muted-foreground tabular-nums md:table-cell">
                    {format.dateTime(new Date(campaign.created_at), { dateStyle: "medium", timeZone: workspace.timezone })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
