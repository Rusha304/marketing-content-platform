import { AlertTriangleIcon, CheckCircle2Icon, CircleDashedIcon, GitCompareIcon, SearchXIcon, UserCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { FactCheckStatus } from "@/lib/facts/crosscheck";
import { cn } from "cn";

const LOOK: Record<FactCheckStatus, { icon: typeof CheckCircle2Icon; className: string }> = {
  agreed: {
    icon: CheckCircle2Icon,
    className: "border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200",
  },
  disagreed: {
    icon: AlertTriangleIcon,
    className: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  },
  ungrounded: {
    icon: SearchXIcon,
    className: "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  },
  conflict: {
    icon: GitCompareIcon,
    className: "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  },
  unchecked: { icon: CircleDashedIcon, className: "border-border text-muted-foreground" },
};

/**
 * What the independent checks found about a fact: an icon and words, never
 * colour alone, styled like the library's status badges. An unchecked fact
 * says whether the checks have not run yet or cannot check its kind.
 */
export function CheckBadge({ status, personOnly = false }: { status: FactCheckStatus; personOnly?: boolean }) {
  const t = useTranslations("facts.checks");
  const { icon: Icon, className } = personOnly && status === "unchecked" ? { icon: UserCheckIcon, className: LOOK.unchecked.className } : LOOK[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors duration-150",
        className,
      )}
      data-testid="check-badge"
      data-check={status}
    >
      <Icon aria-hidden className="size-3.5" />
      {personOnly && status === "unchecked" ? t("personOnly") : t(`status.${status}`)}
    </span>
  );
}
