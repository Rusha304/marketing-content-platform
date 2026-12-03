"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

/**
 * Posts published per week. The chart is a picture of the numbers, so a
 * sentence states the gist and the same numbers are one click away as a table.
 */
export function PublishChart({ weeks }: { weeks: { week: string; published: number }[] }) {
  const t = useTranslations("dashboard.chart");
  const format = useFormatter();
  const id = useId();
  const [asTable, setAsTable] = useState(false);
  const config = { published: { label: t("series"), color: "var(--chart-2)" } } satisfies ChartConfig;
  const label = (week: string) => format.dateTime(new Date(`${week}T00:00:00Z`), { month: "short", day: "numeric", timeZone: "UTC" });
  const total = weeks.reduce((sum, week) => sum + week.published, 0);
  const busiest = weeks.reduce((best, week) => (week.published > best.published ? week : best), weeks[0] ?? { week: "", published: 0 });

  return (
    <div className="flex flex-col gap-3">
      <p id={`${id}-summary`} className="text-sm text-muted-foreground">
        {total === 0 ? t("summaryNone") : t("summary", { total, week: label(busiest.week), count: busiest.published })}
      </p>
      {asTable ? (
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableCaption")}</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-1.5 font-medium">{t("weekOf")}</th>
              <th scope="col" className="py-1.5 text-right font-medium">{t("series")}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week.week} className="border-b last:border-0">
                <td className="py-1.5">{label(week.week)}</td>
                <td className="py-1.5 text-right tabular-nums">{week.published}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ChartContainer config={config} className="aspect-auto h-44 w-full" aria-describedby={`${id}-summary`} role="img" aria-label={t("tableCaption")}>
          <BarChart data={weeks} margin={{ left: -24, right: 4, top: 4 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="week" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={label} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
            <ChartTooltip cursor={false} content={<ChartTooltipContent labelFormatter={(value) => label(String(value))} />} />
            <Bar dataKey="published" fill="var(--color-published)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ChartContainer>
      )}
      <Button type="button" variant="ghost" size="xs" className="self-start text-muted-foreground" onClick={() => setAsTable((value) => !value)}>
        {asTable ? t("showChart") : t("showTable")}
      </Button>
    </div>
  );
}
