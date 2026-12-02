"use client";

import { useTranslations } from "next-intl";
import { splitPlaceholders } from "@/lib/facts/placeholders";

/**
 * Post copy with each {{confirm:...}} placeholder shown as a highlighted chip
 * naming the detail to confirm.
 */
export function CopyText({ text, className, testId }: { text: string; className?: string; testId?: string }) {
  const t = useTranslations("campaigns.flags");
  return (
    <p className={className} data-testid={testId}>
      {splitPlaceholders(text).map((part, i) =>
        "field" in part ? (
          <mark
            key={i}
            data-testid="placeholder-chip"
            data-field={part.field}
            className="mx-0.5 rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
          >
            {t("chip", { field: t(`fields.${part.field}`) })}
          </mark>
        ) : (
          <span key={i} className="whitespace-pre-line">
            {part.text}
          </span>
        ),
      )}
    </p>
  );
}
