"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useRef } from "react";
import { toast } from "sonner";
import { EvidenceQuote } from "@/components/facts/review-table";
import { Button } from "@/components/ui/button";
import { chooseFactValue, type FactsActionState } from "@/lib/facts/actions";
import type { ConflictView } from "@/lib/facts/queries";
import { reach } from "@/lib/reach";

/**
 * Facts from different sources that give the same thing different values,
 * side by side, each with where it is written. "Use this value" confirms it
 * and rejects the others; "Keep both" says they are about different things.
 */
export function ConflictCard({ workspace, conflict, canEdit }: { workspace: string; conflict: ConflictView; canEdit: boolean }) {
  const t = useTranslations("facts");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const heading = useRef<HTMLHeadingElement>(null);
  const [, choose, pending] = useActionState(async (previous: FactsActionState, formData: FormData) => {
    const result = await reach(() => chooseFactValue(previous, formData));
    // The card goes away once settled; focus moves to the facts list rather than falling to the page.
    if (result?.ok) requestAnimationFrame(() => (document.getElementById("facts-tab-title") ?? heading.current)?.focus());
    if (!result) toast.error(network("network"));
    else if (result.error === "closed") toast.error(t("conflicts.closed"));
    else if (result.error === "changed") toast.error(t("conflicts.changed"));
    else if (result.error) toast.error(result.error === "notAllowed" ? t("review.readOnly") : common("unexpectedError"));
    else if (result.chosen === "keep") toast.success(t("conflicts.kept"));
    else toast.success(t("conflicts.chosen", { value: conflict.facts.find((fact) => fact.id === result.chosen)?.valueText ?? "" }));
    return result ?? previous;
  }, {});
  const submit = (fact: string) => {
    const data = new FormData();
    data.set("workspace", workspace);
    data.set("conflict", conflict.id);
    data.set("fact", fact);
    // What the person was shown: if the conflict has changed since, nothing is decided.
    for (const shown of conflict.facts) data.append("seen", shown.id);
    startTransition(() => choose(data));
  };
  const headingId = `conflict-${conflict.id}`;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl border bg-card p-4" data-testid="conflict" data-attribute={conflict.attribute}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 ref={heading} id={headingId} tabIndex={-1} className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
          {t("conflicts.heading", { attribute: t(`attributes.${conflict.attribute}`), subject: conflict.subject })}
          {conflict.campaign && (
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground" data-testid="conflict-campaign">
              {t("conflicts.inCampaign", { name: conflict.campaign })}
            </span>
          )}
        </h3>
        {canEdit && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => submit("keep")}
            aria-label={t("conflicts.keepLabel", { attribute: t(`attributes.${conflict.attribute}`), subject: conflict.subject })}
          >
            {t("conflicts.keep")}
          </Button>
        )}
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {conflict.facts.map((fact) => (
          <li key={fact.id} className="flex flex-col gap-2 rounded-lg border p-3" data-testid="conflict-fact">
            <p className="text-lg font-medium tabular-nums [overflow-wrap:anywhere]">{fact.valueText}</p>
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {t("review.where", { source: fact.source.title, where: fact.page ? t("page", { page: fact.page }) : t("noPage") })}
              {fact.status === "confirmed" && ` · ${t("conflicts.confirmed")}`}
            </p>
            {fact.evidence && <EvidenceQuote evidence={fact.evidence} label={t("checks.inText")} />}
            {canEdit && (
              <Button
                type="button"
                size="sm"
                className="self-start"
                disabled={pending}
                onClick={() => submit(fact.id)}
                aria-label={t("conflicts.useLabel", { value: fact.valueText, source: fact.source.title })}
              >
                {t("conflicts.use")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
