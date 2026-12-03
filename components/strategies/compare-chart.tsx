"use client";

import { useFormatter, useTranslations } from "next-intl";
import { ChartFrame } from "@/components/analytics/chart-frame";
import type { StrategyResult } from "@/lib/analytics/strategy";
import { SERIES_COLORS } from "@/lib/ui/palette";

/** Lift on a log axis, so 0.5× and 2× sit equally far from the usual (1×). */
function axisFor(results: StrategyResult[]) {
  const values = results.flatMap((result) => [...result.lifts, result.low ?? 1, result.high ?? 1]).filter((value) => value > 0);
  const low = Math.min(0.25, ...values);
  const high = Math.max(4, ...values);
  const span = Math.log(high) - Math.log(low);
  return {
    x: (value: number) => `${((Math.log(Math.max(value, low)) - Math.log(low)) / span) * 100}%`,
    ticks: [0.25, 0.5, 1, 2, 4, 8].filter((tick) => tick >= low && tick <= high),
  };
}

/**
 * Each strategy's median lift with its 90% interval, and every item it holds
 * as a dot over the middle half of its results. Drawn once; the table under
 * the toggle has the same numbers.
 */
export function CompareChart({ names, colors, results }: { names: string[]; colors?: string[]; results: StrategyResult[] }) {
  const t = useTranslations("strategies.compare");
  const confidence = useTranslations("strategies.recommendations.confidence");
  const format = useFormatter();
  const times = (value: number | null) => (value === null ? "–" : `${format.number(value, { maximumFractionDigits: 2, minimumFractionDigits: 1 })}×`);
  const axis = axisFor(results);
  const ranked = results.map((result, index) => ({ result, index })).filter(({ result }) => result.lift !== null && result.n >= 5);
  const best = [...ranked].sort((a, b) => b.result.lift! - a.result.lift!)[0];

  return (
    <ChartFrame
      testId="compare-chart"
      summary={best ? t("summary", { best: names[best.index]!, lift: times(best.result.lift), count: best.result.n }) : t("summaryNone")}
      chart={(describedBy) => (
        <div role="group" aria-label={t("chart")} aria-describedby={describedBy} className="flex flex-col gap-4">
          {results.map((result, index) => {
            const color = colors?.[index] ?? SERIES_COLORS[index % SERIES_COLORS.length];
            return (
              <div key={index} className="grid gap-1.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center" data-testid="compare-row">
                <span className="min-w-0 truncate text-sm font-medium" title={names[index]}>
                  <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full align-middle" style={{ backgroundColor: color }} />
                  {names[index]}
                </span>
                <div className="relative h-10" role="img" aria-label={`${names[index]}: ${times(result.lift)} (${result.low !== null ? `${t("columns.interval")} ${times(result.low)}–${times(result.high)}` : t("noInterval")}), n = ${result.n}`}>
                  {/* The usual: a lift of 1. */}
                  <span aria-hidden className="absolute inset-y-0 w-px bg-border" style={{ left: axis.x(1) }} />
                  {result.spread && (
                    <span
                      aria-hidden
                      className="absolute top-1/2 h-4 -translate-y-1/2 rounded-sm opacity-20"
                      style={{ left: axis.x(result.spread.q1), width: `calc(${axis.x(result.spread.q3)} - ${axis.x(result.spread.q1)})`, backgroundColor: color }}
                    />
                  )}
                  {result.lifts.map((lift, dot) => (
                    <span
                      key={dot}
                      aria-hidden
                      className="absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-60"
                      style={{ left: axis.x(lift), backgroundColor: color }}
                    />
                  ))}
                  {result.low !== null && result.high !== null && (
                    <span aria-hidden className="absolute top-1/2 h-0.5 -translate-y-1/2" style={{ left: axis.x(result.low), width: `calc(${axis.x(result.high)} - ${axis.x(result.low)})`, backgroundColor: color }} />
                  )}
                  {result.lift !== null && (
                    <span aria-hidden className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card" style={{ left: axis.x(result.lift), backgroundColor: color }} />
                  )}
                </div>
              </div>
            );
          })}
          <div aria-hidden className="grid sm:grid-cols-[10rem_minmax(0,1fr)]">
            <span />
            <div className="relative h-5 text-xs text-muted-foreground">
              {axis.ticks.map((tick) => (
                <span key={tick} className="absolute -translate-x-1/2 tabular-nums" style={{ left: axis.x(tick) }}>
                  {times(tick)}
                </span>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("spreadSummary")}</p>
        </div>
      )}
      table={
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableCaption")}</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-1.5 pr-3 font-medium">{t("columns.strategy")}</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">{t("columns.n")}</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">{t("columns.lift")}</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">{t("columns.interval")}</th>
              <th scope="col" className="py-1.5 pr-3 font-medium">{t("columns.againstUsual")}</th>
            </tr>
          </thead>
          <tbody>
            {results.map((result, index) => (
              <tr key={index} className="border-b last:border-0">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">{names[index]}</th>
                <td className="py-1.5 pr-3 text-right tabular-nums">{format.number(result.n)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{times(result.lift)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{result.low === null ? "–" : `${times(result.low)}–${times(result.high)}`}</td>
                <td className="py-1.5 pr-3">{confidence(result.confidence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
