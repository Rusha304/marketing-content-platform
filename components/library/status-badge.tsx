"use client";

import { AlertCircleIcon, CheckCircle2Icon, ClockIcon, HourglassIcon, Loader2Icon, UploadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "cn";

export type SourceStatus = "uploading" | "pending" | "processing" | "ready" | "failed" | "needs_model";

export const STATUS_STYLE: Record<SourceStatus, { icon: typeof ClockIcon; className: string; spin?: boolean }> = {
  uploading: { icon: UploadIcon, className: "border-border text-muted-foreground" },
  pending: { icon: ClockIcon, className: "border-border text-muted-foreground" },
  processing: {
    icon: Loader2Icon,
    className: "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200",
    spin: true,
  },
  ready: {
    icon: CheckCircle2Icon,
    className: "border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200",
  },
  failed: {
    icon: AlertCircleIcon,
    className: "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  },
  needs_model: {
    icon: HourglassIcon,
    className: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  },
};

/** Icon plus text, never colour alone. Only the colour fades when it changes. */
export function StatusBadge({ status }: { status: SourceStatus }) {
  const t = useTranslations("library");
  const { icon: Icon, className, spin } = STATUS_STYLE[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors duration-150",
        className,
      )}
      title={status === "needs_model" ? t("statusHelp.needs_model") : undefined}
      data-status={status}
    >
      <Icon aria-hidden className={cn("size-3.5", spin && "motion-safe:animate-spin")} />
      {t(`status.${status}`)}
    </span>
  );
}
