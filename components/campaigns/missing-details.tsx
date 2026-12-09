"use client";

import { useTranslations } from "next-intl";
import { FlagItem } from "@/components/campaigns/post-card";
import type { FlagRow } from "@/lib/campaigns/queries";

/**
 * The details a campaign's posts need and its files do not give (an end date,
 * terms...), asked for once: a value supplied here fills every post that
 * needs it, in every language. Each post shows only its "to confirm" chips.
 */
export function MissingDetails({
  workspace,
  campaign,
  flags,
  canEdit,
  canWriteAgain = false,
  defaultCurrency,
  compact = false,
}: {
  workspace: string;
  campaign: string;
  /** One open missing-detail flag per detail. */
  flags: FlagRow[];
  canEdit: boolean;
  canWriteAgain?: boolean;
  defaultCurrency: string;
  /** Quiet rows under a short heading, for inside the written posts' dialog. */
  compact?: boolean;
}) {
  const t = useTranslations("campaigns.missingDetails");
  if (flags.length === 0) return null;
  if (compact) {
    return (
      <section aria-labelledby="missing-details-title" className="flex flex-col rounded-lg bg-muted/40 px-4 py-3" data-testid="missing-details">
        <h3 id="missing-details-title" className="text-sm font-medium">
          {t("compactTitle", { count: flags.length })}
        </h3>
        <p className="text-xs text-muted-foreground">{t("compactHelp")}</p>
        <ul className="divide-y">
          {flags.map((flag) => (
            <FlagItem key={flag.id} workspace={workspace} campaign={campaign} flag={flag} canEdit={canEdit} canWriteAgain={canWriteAgain} defaultCurrency={defaultCurrency} compact />
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section aria-labelledby="missing-details-title" className="flex flex-col gap-3 rounded-lg border p-4" data-testid="missing-details">
      <div className="flex flex-col gap-0.5">
        <h2 id="missing-details-title" className="text-sm font-medium">
          {t("title")}
        </h2>
        <p className="text-xs text-muted-foreground">{t("help")}</p>
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {flags.map((flag) => (
          <FlagItem
            key={flag.id}
            workspace={workspace}
            campaign={campaign}
            flag={flag}
            canEdit={canEdit}
            canWriteAgain={canWriteAgain}
            defaultCurrency={defaultCurrency}
          />
        ))}
      </ul>
    </section>
  );
}
