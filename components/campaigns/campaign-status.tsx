"use client";

import { ArchiveIcon, BookOpenCheckIcon, PencilLineIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { STATUS_STYLE } from "@/components/library/status-badge";
import { shownStage } from "@/lib/campaigns/stages";
import type { Database } from "@/lib/db/types";
import { cn } from "cn";

type CampaignStatus = Database["public"]["Enums"]["campaign_status"];

const STYLE: Record<CampaignStatus, (typeof STATUS_STYLE)[keyof typeof STATUS_STYLE]> = {
  draft: { icon: PencilLineIcon, className: "border-border text-muted-foreground" },
  generating: STATUS_STYLE.processing,
  needs_model: STATUS_STYLE.needs_model,
  ready: STATUS_STYLE.ready,
  failed: STATUS_STYLE.failed,
  archived: { icon: ArchiveIcon, className: "border-border text-muted-foreground" },
};


/** Icon plus text, as the library's status badges. While posts are being made, the stage they are in. */
export function CampaignStatus({ status, stage = null }: { status: CampaignStatus; stage?: string | null }) {
  const t = useTranslations("campaigns.status");
  const steps = useTranslations("campaigns.progress.steps");
  // Written posts wait for a person: nothing is working on them, so no spinner.
  if (status === "generating" && stage === "written") {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/40 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-primary"
        data-status={status}
        data-stage="written"
      >
        <BookOpenCheckIcon aria-hidden className="size-3.5" />
        {t("waitingForYou")}
      </span>
    );
  }
  // A campaign written again reads "writing" until its new run moves on, never its last run's "ready".
  const underway = status === "generating" ? shownStage(status, stage) : null;
  const { icon: Icon, className, spin } = STYLE[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors duration-150",
        className,
      )}
      data-status={status}
      data-stage={underway ?? undefined}
    >
      <Icon aria-hidden className={cn("size-3.5", spin && "motion-safe:animate-spin")} />
      {underway ? `${steps(underway)}…` : t(status)}
    </span>
  );
}
