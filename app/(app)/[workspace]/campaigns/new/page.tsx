import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { CampaignForm } from "@/components/campaigns/campaign-form";
import { recommendationPrefill } from "@/lib/analytics/recommendation-queries";
import { subjectOf } from "@/lib/analytics/subject";
import { requireUser } from "@/lib/auth/session";
import { businessFiles, campaignFiles, generationQuota, keyDetails } from "@/lib/campaigns/queries";
import { env } from "@/lib/env";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function NewCampaignPage({ params, searchParams }: PageProps<"/[workspace]/campaigns/new">) {
  const workspace = await getWorkspace((await params).workspace);
  const query = await searchParams;
  const user = await requireUser(`/${workspace.id}/campaigns/new`);
  const [{ used: sources, leftOut }, details, files, quota, t, locale, format, prefill] = await Promise.all([
    businessFiles(workspace.id),
    keyDetails(workspace.id),
    campaignFiles(workspace.id, user.id),
    generationQuota(workspace.id),
    getTranslations("campaigns"),
    getLocale(),
    getFormatter(),
    recommendationPrefill(workspace.id, typeof query.recommendation === "string" ? query.recommendation : null),
  ]);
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
        <h1 className="text-2xl font-medium tracking-tight">{t("form.title")}</h1>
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
          prefill={
            prefill && {
              ...prefill,
              subject: subjectOf(prefill)[locale === "ko" ? "ko" : "en"],
              slots: prefill.slots.length
                ? format.list(
                    prefill.slots.map((slot) =>
                      format.dateTime(new Date(Date.UTC(2023, 0, 1 + slot.weekday, slot.hour)), { weekday: "short", hour: "numeric", timeZone: "UTC" }),
                    ),
                  )
                : null,
            }
          }
          sources={sources.map((source) => ({ id: source.id, title: source.title, url: source.url, factCount: source.factCount }))}
          leftOutOffers={leftOut.length}
          details={details}
          files={files}
          publicKey={env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
        />
      )}
    </>
  );
}
