"use client";

import { useFormatter, useTranslations } from "next-intl";
import { ChartFrame } from "@/components/analytics/chart-frame";
import { bestCell, BLOCKS, type Cell } from "@/lib/analytics/board";

/** Monday first, as most of the app's readers count a week. */
const DAYS = [1, 2, 3, 4, 5, 6, 0];

/**
 * Median lift by day and three-hour block. Darker means better than the
 * account's usual; each cell names its count and lift for screen readers, and
 * the table shows the same numbers.
 */
export function Heatmap({ cells, timeZone }: { cells: Cell[]; timeZone: string }) {
  const t = useTranslations("analytics.heatmap");
  const format = useFormatter();
  const dayName = (weekday: number, style: "short" | "long") =>
    format.dateTime(new Date(Date.UTC(2023, 0, 1 + weekday)), { weekday: style, timeZone: "UTC" });
  const lift = (value: number) => `${format.number(value, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}×`;
  const at = (weekday: number, block: number) => cells.find((cell) => cell.weekday === weekday && cell.block === block)!;
  const best = bestCell(cells);
  const highest = Math.max(1.0001, ...cells.map((cell) => cell.lift ?? 0));
  // Below the usual: faint; the usual: a quarter; the best: full.
  const strength = (value: number) => Math.min(1, Math.max(0.12, value <= 1 ? 0.12 + 0.18 * value : 0.3 + (0.7 * (value - 1)) / (highest - 1)));
  const blocks = Array.from({ length: BLOCKS }, (_, block) => block);
  type Block = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7";
  const blockName = (block: number) => t(`blocks.${String(block) as Block}`);
  const blockStart = (block: number) => t(`blockShort.${String(block) as Block}`);

  return (
    <ChartFrame
      testId="heatmap"
      summary={best ? t("summary", { day: dayName(best.weekday, "long"), block: blockName(best.block), lift: lift(best.lift!) }) : t("summaryNone")}
      chart={(describedBy) => (
        <div role="group" aria-label={t("tableCaption")} aria-describedby={describedBy} className="flex flex-col gap-2">
          <div className="grid grid-cols-[2.5rem_repeat(8,minmax(0,1fr))] gap-1 text-xs text-muted-foreground">
            <span />
            {blocks.map((block) => (
              <span key={block} className="text-center tabular-nums">{blockStart(block)}</span>
            ))}
            {DAYS.map((weekday) => (
              <div key={weekday} className="contents">
                <span className="self-center">{dayName(weekday, "short")}</span>
                {blocks.map((block) => {
                  const cell = at(weekday, block);
                  const label = t("cell", {
                    day: dayName(weekday, "long"),
                    block: blockName(block),
                    count: cell.n,
                    lift: cell.lift === null ? "" : lift(cell.lift),
                  });
                  return (
                    <span
                      key={block}
                      role="img"
                      aria-label={label}
                      title={label}
                      className="relative h-7 rounded-sm border border-border/60"
                      data-count={cell.n}
                    >
                      {cell.lift !== null && (
                        <span aria-hidden className="absolute inset-0 rounded-[inherit] bg-chart-2" style={{ opacity: strength(cell.lift) }} />
                      )}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <div aria-hidden className="flex items-center gap-2 self-end text-xs text-muted-foreground">
            {t("legendLow")}
            <span className="flex gap-0.5">
              {[0.12, 0.3, 0.55, 0.8, 1].map((value) => (
                <span key={value} className="size-3 rounded-sm bg-chart-2" style={{ opacity: value }} />
              ))}
            </span>
            {t("legendHigh")}
          </div>
          <p className="text-xs text-muted-foreground">{t("note", { timezone: timeZone })}</p>
        </div>
      )}
      table={
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableCaption")}</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-1.5 pr-2 font-medium">{t("day")}</th>
              {blocks.map((block) => (
                <th key={block} scope="col" className="py-1.5 pr-2 text-right font-medium tabular-nums">{blockStart(block)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS.map((weekday) => (
              <tr key={weekday} className="border-b last:border-0">
                <th scope="row" className="py-1.5 pr-2 text-left font-normal">{dayName(weekday, "short")}</th>
                {blocks.map((block) => {
                  const cell = at(weekday, block);
                  return (
                    <td key={block} className="py-1.5 pr-2 text-right tabular-nums">
                      {cell.lift === null ? "–" : `${lift(cell.lift)} (${cell.n})`}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
