"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * A chart is a picture of numbers: a sentence states the gist, and the same
 * numbers are one click away as a table. The choice is not remembered, so
 * every visit starts with the picture.
 */
export function ChartFrame({
  summary,
  chart,
  table,
  testId,
}: {
  summary: string;
  chart: (describedBy: string) => ReactNode;
  table: ReactNode;
  testId?: string;
}) {
  const t = useTranslations("analytics.table");
  const id = useId();
  const [asTable, setAsTable] = useState(false);
  return (
    <div className="flex flex-col gap-3" data-testid={testId} data-view={asTable ? "table" : "chart"}>
      <p id={`${id}-summary`} className="text-sm text-muted-foreground" data-testid={testId ? `${testId}-summary` : undefined}>
        {summary}
      </p>
      {asTable ? <div className="overflow-x-auto">{table}</div> : chart(`${id}-summary`)}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="self-start text-muted-foreground"
        aria-pressed={asTable}
        onClick={() => setAsTable((value) => !value)}
      >
        {asTable ? t("showChart") : t("showTable")}
      </Button>
    </div>
  );
}
