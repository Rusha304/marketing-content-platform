"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartFrame } from "@/components/analytics/chart-frame";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { TypeKey, WeekRow } from "@/lib/analytics/board";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { CONTENT_TYPE_COLOR } from "@/lib/ui/palette";

const ORDER: TypeKey[] = [...CONTENT_TYPES, "unlabelled"];
const colorOf = (key: TypeKey) => (key === "unlabelled" ? "var(--muted-foreground)" : CONTENT_TYPE_COLOR[key]);

/** Views per week posted, stacked by content type. Drawn once, never animated. */
export function ViewsChart({ weeks, labels, items }: { weeks: WeekRow[]; labels: Record<TypeKey, string>; items: number }) {
  const t = useTranslations("analytics.views");
  const format = useFormatter();
  const present = ORDER.filter((key) => weeks.some((week) => (week.views[key] ?? 0) > 0));
  const config = Object.fromEntries(present.map((key) => [key, { label: labels[key], color: colorOf(key) }])) satisfies ChartConfig;
  const data = weeks.map((week) => ({ week: week.week, ...Object.fromEntries(present.map((key) => [key, week.views[key] ?? 0])) }));
  const day = (week: string) => format.dateTime(new Date(`${week}T00:00:00Z`), { month: "short", day: "numeric", timeZone: "UTC" });
  const total = weeks.reduce((sum, week) => sum + week.total, 0);
  const byType = present
    .map((key) => ({ key, views: weeks.reduce((sum, week) => sum + (week.views[key] ?? 0), 0) }))
    .sort((a, b) => b.views - a.views);

  return (
    <ChartFrame
      testId="views-chart"
      summary={
        total === 0 || !byType[0]
          ? t("summaryNone")
          : t("summary", { total: format.number(total), count: items, type: labels[byType[0].key] })
      }
      chart={(describedBy) => (
        <ChartContainer config={config} className="aspect-auto h-64 w-full" role="img" aria-label={t("tableCaption")} aria-describedby={describedBy}>
          <BarChart data={data} margin={{ left: -8, right: 4, top: 4 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="week" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={day} minTickGap={16} />
            <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(value: number) => format.number(value, { notation: "compact" })} />
            <ChartTooltip cursor={false} content={<ChartTooltipContent labelFormatter={(value) => day(String(value))} />} />
            <ChartLegend content={<ChartLegendContent className="flex-wrap gap-x-4 gap-y-1" />} />
            {present.map((key) => (
              <Bar key={key} dataKey={key} stackId="views" fill={`var(--color-${key})`} isAnimationActive={false} />
            ))}
          </BarChart>
        </ChartContainer>
      )}
      table={
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableCaption")}</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-1.5 pr-3 font-medium">{t("week")}</th>
              {present.map((key) => (
                <th key={key} scope="col" className="py-1.5 pr-3 text-right font-medium">{labels[key]}</th>
              ))}
              <th scope="col" className="py-1.5 text-right font-medium">{t("total")}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week.week} className="border-b last:border-0">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">{day(week.week)}</th>
                {present.map((key) => (
                  <td key={key} className="py-1.5 pr-3 text-right tabular-nums">{format.number(week.views[key] ?? 0)}</td>
                ))}
                <td className="py-1.5 text-right tabular-nums">{format.number(week.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
