"use client";

import { ArchiveIcon, PencilLineIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { STATUS_STYLE } from "@/components/library/status-badge";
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

/** Icon plus text, as the library's status badges. */
export function CampaignStatus({ status }: { status: CampaignStatus }) {
  const t = useTranslations("campaigns.status");
  const { icon: Icon, className, spin } = STYLE[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors duration-150",
        className,
      )}
      data-status={status}
    >
      <Icon aria-hidden className={cn("size-3.5", spin && "motion-safe:animate-spin")} />
      {t(status)}
    </span>
  );
}
