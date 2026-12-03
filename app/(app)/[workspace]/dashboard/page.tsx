import {
  ArrowRightIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  ClipboardCheckIcon,
  FlagIcon,
  ListChecksIcon,
  type LucideIcon,
  MegaphoneIcon,
  PlugIcon,
  SendIcon,
  ShieldAlertIcon,
  SparklesIcon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { DashboardViews } from "@/components/analytics/dashboard-views";
import { RecommendationCard } from "@/components/strategies/recommendation-card";
import { activeRecommendations } from "@/lib/analytics/recommendation-queries";
import { subjectOf } from "@/lib/analytics/subject";
import { PublishChart } from "@/components/dashboard/publish-chart";
import { buttonVariants } from "@/components/ui/button";
import { dashboardSummary, type DashboardSummary } from "@/lib/dashboard/queries";
import { getWorkspace } from "@/lib/workspaces/queries";
import { cn } from "cn";

interface Step {
  key: "addSource" | "firstCampaign" | "review" | "publish" | "flags" | "connect" | "facts" | "alerts";
  icon: LucideIcon;
  href: string;
  count?: number;
}

/** What to do next, most useful first, for this person's role. */
function nextSteps(summary: DashboardSummary, role: string, base: string): Step[] {
  const edits = role !== "reviewer";
  const approves = role === "owner" || role === "reviewer";
  const steps: Step[] = [];
  if (edits && summary.sources === 0) steps.push({ key: "addSource", icon: UploadIcon, href: `${base}/library` });
  if (edits && summary.campaigns === 0) steps.push({ key: "firstCampaign", icon: SparklesIcon, href: `${base}/campaigns/new` });
  if (approves && summary.toApprove > 0) steps.push({ key: "review", icon: ClipboardCheckIcon, href: `${base}/campaigns`, count: summary.toApprove });
  if (edits && summary.approved > 0) steps.push({ key: "publish", icon: SendIcon, href: `${base}/campaigns`, count: summary.approved });
  if (edits && summary.openFlags > 0) steps.push({ key: "flags", icon: FlagIcon, href: `${base}/campaigns`, count: summary.openFlags });
  if (edits && summary.factsToConfirm > 0) steps.push({ key: "facts", icon: ListChecksIcon, href: `${base}/facts`, count: summary.factsToConfirm });
  if (role === "owner" && summary.highAlerts > 0) {
    // Serious enough to come first.
    steps.unshift({ key: "alerts", icon: ShieldAlertIcon, href: `${base}/security?open=1`, count: summary.highAlerts });
  }
  if (role === "owner" && summary.activeAccounts === 0) steps.push({ key: "connect", icon: PlugIcon, href: `${base}/settings/accounts` });
  return steps;
}

export default async function DashboardPage({ params }: PageProps<"/[workspace]/dashboard">) {
  const workspace = await getWorkspace((await params).workspace);
  const [t, summary, format, channels, recommendations, locale] = await Promise.all([
    getTranslations(),
    dashboardSummary(workspace.id),
    getFormatter(),
    getTranslations("campaigns.channels"),
    activeRecommendations(workspace.id),
    getLocale(),
  ]);
  // The strongest thing the measured results say to do next.
  const top = recommendations[0];
  const ui = locale === "ko" ? "ko" : "en";
  const base = `/${workspace.id}`;
  const steps = nextSteps(summary, workspace.role, base);
  const kpis: { key: "inReview" | "approved" | "dueThisWeek" | "published"; value: number; icon: LucideIcon; href: string }[] = [
    { key: "inReview", value: summary.inReview, icon: ClipboardCheckIcon, href: `${base}/campaigns` },
    { key: "approved", value: summary.approved, icon: CheckCircle2Icon, href: `${base}/campaigns` },
    { key: "dueThisWeek", value: summary.dueThisWeek, icon: CalendarClockIcon, href: `${base}/calendar` },
    { key: "published", value: summary.publishedLast30, icon: MegaphoneIcon, href: `${base}/calendar` },
  ];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-medium tracking-tight">{t("dashboard.welcome", { workspace: workspace.name })}</h1>
          <p className="text-sm text-muted-foreground">{t("dashboard.yourRole", { role: t(`roles.${workspace.role}`) })}</p>
        </div>
        {workspace.role !== "reviewer" && (
          <Link href={`${base}/campaigns/new`} className={buttonVariants({ className: "gap-1.5" })}>
            <SparklesIcon aria-hidden />
            {t("dashboard.newCampaign")}
          </Link>
        )}
      </div>

      <section aria-labelledby="kpi-title">
        <h2 id="kpi-title" className="sr-only">
          {t("dashboard.kpiTitle")}
        </h2>
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="kpis">
          {kpis.map((kpi) => (
            <li key={kpi.key}>
              <Link
                href={kpi.href}
                className="group flex h-full flex-col gap-3 rounded-xl border bg-card p-4 transition-colors duration-150 outline-none hover:border-foreground/20 focus-visible:ring-3 focus-visible:ring-ring"
                data-kpi={kpi.key}
              >
                <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                  {t(`dashboard.kpi.${kpi.key}`)}
                  <kpi.icon aria-hidden className="size-4 shrink-0 text-muted-foreground/70" />
                </span>
                <span className="text-[1.75rem] leading-none font-medium tracking-tight tabular-nums md:text-[2.375rem]">{format.number(kpi.value)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <DashboardViews workspace={workspace} />

      {top && (
        <section aria-labelledby="recommended-title" className="flex flex-col gap-3" data-testid="dashboard-recommendation">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="recommended-title" className="text-lg font-medium">
              {t("dashboard.recommended.title")}
            </h2>
            <Link href={`${base}/strategies`} className="text-sm font-medium text-brand-strong underline-offset-4 hover:underline">
              {t("dashboard.recommended.all", { count: recommendations.length })}
            </Link>
          </div>
          <div className="flex max-w-xl">
            <RecommendationCard card={top} subject={subjectOf(top)[ui]} locale={ui} workspace={workspace.id} canEdit={workspace.role !== "reviewer"} />
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="chart-title" className="flex flex-col gap-3 rounded-xl border bg-card p-5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="chart-title" className="font-medium">
              {t("dashboard.chart.title")}
            </h2>
            <span className="text-xs text-muted-foreground">{t("dashboard.chart.window")}</span>
          </div>
          <PublishChart weeks={summary.weekly} />
        </section>

        <section aria-labelledby="steps-title" className="flex flex-col gap-3 rounded-xl border bg-card p-5">
          <h2 id="steps-title" className="font-medium">
            {t("dashboard.steps.title")}
          </h2>
          {steps.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="all-caught-up">
              <CheckCircle2Icon aria-hidden className="size-4 text-chart-7" />
              {t("dashboard.steps.none")}
            </p>
          ) : (
            <ul className="-mx-2 flex flex-col" data-testid="next-steps">
              {steps.map((step) => (
                <li key={step.key}>
                  <Link
                    href={step.href}
                    className="group flex items-center gap-3 rounded-lg px-2 py-2 text-sm transition-colors duration-150 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-strong">
                      <step.icon aria-hidden className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">{t(`dashboard.steps.${step.key}`, { count: step.count ?? 0 })}</span>
                    <ArrowRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="week-title" className="flex flex-col gap-3 rounded-xl border bg-card p-5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="week-title" className="font-medium">
            {t("dashboard.week.title")}
          </h2>
          <Link href={`${base}/calendar`} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            {t("dashboard.week.openCalendar")}
          </Link>
        </div>
        {summary.upcoming.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("dashboard.week.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y" data-testid="upcoming">
            {summary.upcoming.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
                <span className="w-36 shrink-0 text-muted-foreground tabular-nums">
                  {format.dateTime(new Date(item.scheduledAt), { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: workspace.timezone })}
                </span>
                <Link
                  href={`${base}/campaigns/${item.campaignId}/posts/${item.postId}#publishing`}
                  className={cn("min-w-0 flex-1 truncate font-medium underline-offset-4 hover:underline")}
                >
                  {item.campaignName}
                </Link>
                <span className="text-muted-foreground">
                  {channels(item.channel)}
                  {item.accountName && ` · ${item.accountName}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
