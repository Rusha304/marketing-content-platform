"use client";

import { useTranslations } from "next-intl";
import { FlagItem } from "@/components/campaigns/post-card";
import type { FlagRow } from "@/lib/campaigns/queries";

/**
 * The details a campaign's posts need and its files do not give (an end date,
 * terms...), asked for once in one calm card: a row per detail with its field
 * and an Add button. A value added here fills every post that needs it, in
 * every language. Each post shows only its "to confirm" chips.
 */
export function MissingDetails({
  workspace,
  campaign,
  flags,
  canEdit,
  canWriteAgain = false,
  defaultCurrency,
}: {
  workspace: string;
  campaign: string;
  /** One open missing-detail flag per detail. */
  flags: FlagRow[];
  canEdit: boolean;
  canWriteAgain?: boolean;
  defaultCurrency: string;
}) {
  const t = useTranslations("campaigns.missingDetails");
  if (flags.length === 0) return null;
  return (
    <section aria-labelledby="missing-details-title" className="flex flex-col gap-1 rounded-lg border p-4" data-testid="missing-details">
      <h2 id="missing-details-title" className="text-sm font-medium">
        {t("title", { count: flags.length })}
      </h2>
      <p className="text-xs text-muted-foreground">{canEdit ? t("help") : t("helpReadOnly")}</p>
      <ul className="divide-y">
        {flags.map((flag) => (
          <FlagItem
            key={flag.id}
            workspace={workspace}
            campaign={campaign}
            flag={flag}
            canEdit={canEdit}
            canWriteAgain={canWriteAgain}
            defaultCurrency={defaultCurrency}
            compact
          />
        ))}
      </ul>
    </section>
  );
}
