import { ArrowRightIcon, EyeIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { change, inPeriod, totals } from "@/lib/analytics/board";
import { measurements } from "@/lib/analytics/queries";

/**
 * The dashboard's view count: views of what was posted in the last 30 days,
 * against the 30 days before, with the way to the board.
 */
export async function DashboardViews({ workspace }: { workspace: { id: string; timezone: string } }) {
  const now = new Date();
  const [t, format, data] = await Promise.all([getTranslations("dashboard.views"), getFormatter(), measurements(workspace, now, { details: false })]);
  const current = totals(data.measured.filter((item) => inPeriod(item, now, 30)));
  const before = totals(data.measured.filter((item) => inPeriod(item, now, 30, 1)));
  const delta = change(current.views, before.views);
  return (
    <section aria-labelledby="views-kpi-title" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border bg-card p-4" data-testid="dashboard-views">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <EyeIcon aria-hidden className="size-4 shrink-0" />
        <span id="views-kpi-title">{t("title")}</span>
      </span>
      {current.views === null ? (
        <span className="text-sm">{t("none")}</span>
      ) : (
        <span className="text-[1.75rem] leading-none font-medium tracking-tight tabular-nums">{format.number(current.views)}</span>
      )}
      {delta !== null && (
        <span className="text-sm text-muted-foreground tabular-nums">
          {t("change", { change: format.number(delta, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0 }) })}
        </span>
      )}
      <Link href={`/${workspace.id}/analytics`} className="ml-auto inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        {t("open")}
        <ArrowRightIcon aria-hidden className="size-4" />
      </Link>
    </section>
  );
}
