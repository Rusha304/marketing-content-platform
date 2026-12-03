"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, XAxis, YAxis } from "recharts";
import { ChartFrame } from "@/components/analytics/chart-frame";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { TypeRow } from "@/lib/analytics/board";
import type { ContentType } from "@/lib/analytics/taxonomy";
import { CONTENT_TYPE_COLOR } from "@/lib/ui/palette";

/** Median views per content type (mature items only), with each type's count beside its bar. */
export function TypeChart({ rows, labels, maturing }: { rows: TypeRow[]; labels: Record<ContentType, string>; maturing: number }) {
  const t = useTranslations("analytics.byType");
  const types = useTranslations("contentTypes");
  const format = useFormatter();
  const withViews = rows.filter((row) => row.views !== null);
  const best = [...withViews].sort((a, b) => b.views! - a.views!)[0];
  const config = { views: { label: t("views"), color: "var(--chart-1)" } } satisfies ChartConfig;
  // The count beside a bar is how many items that median is of.
  const data = withViews.map((row) => ({ type: labels[row.type], key: row.type, views: Math.round(row.views!), n: row.nViews }));
  const percent = (value: number | null) => (value === null ? "–" : format.number(value, { style: "percent", maximumFractionDigits: 1 }));
  const summary = [best ? t("summary", { type: labels[best.type], views: format.number(Math.round(best.views!)), count: best.nViews }) : t("summaryNone")];
  if (maturing > 0) summary.push(t("maturing", { count: maturing }));

  return (
    <ChartFrame
      testId="type-chart"
      summary={summary.join(" ")}
      chart={(describedBy) =>
        data.length === 0 ? null : (
          <ChartContainer
            config={config}
            className="aspect-auto w-full"
            style={{ height: `${Math.max(120, data.length * 40 + 24)}px` }}
            role="img"
            aria-label={t("tableCaption")}
            aria-describedby={describedBy}
          >
            <BarChart data={data} layout="vertical" margin={{ left: 0, right: 48, top: 0 }} accessibilityLayer={false}>
              <CartesianGrid horizontal={false} />
              <XAxis type="number" hide />
              <YAxis type="category" dataKey="type" tickLine={false} axisLine={false} width={128} />
              <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel={false} />} />
              <Bar dataKey="views" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                {data.map((row) => (
                  <Cell key={row.key} fill={CONTENT_TYPE_COLOR[row.key]} />
                ))}
                <LabelList dataKey="n" position="right" className="fill-muted-foreground" fontSize={13} formatter={(value: unknown) => `n = ${String(value)}`} />
              </Bar>
            </BarChart>
          </ChartContainer>
        )
      }
      table={
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableCaption")}</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-1.5 pr-3 font-medium">{types("label")}</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">{t("n")}</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">{t("views")}</th>
              <th scope="col" className="py-1.5 text-right font-medium">{t("rate")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.type} className="border-b last:border-0">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">{labels[row.type]}</th>
                <td className="py-1.5 pr-3 text-right tabular-nums">{format.number(row.nViews)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{row.views === null ? "–" : format.number(Math.round(row.views))}</td>
                <td className="py-1.5 text-right tabular-nums">{percent(row.rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
