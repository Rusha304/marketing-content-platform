"use client";

import { CheckIcon, PencilIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState } from "react";
import { toast } from "sonner";
import { CheckBadge } from "@/components/facts/check-badge";
import { EditRow, StatusButton, type FactRow } from "@/components/library/fact-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmAgreedFacts, type FactsActionState } from "@/lib/facts/actions";
import type { Evidence, FactTab, ReviewFact } from "@/lib/facts/queries";
import { reach } from "@/lib/reach";
import { cn } from "cn";

/** The words a value was read from, with the value marked. */
export function EvidenceQuote({ evidence, label }: { evidence: Evidence; label: string }) {
  return (
    <p className="mt-1 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]" data-testid="evidence">
      <span className="sr-only">{label}: </span>
      {evidence.before}
      <mark className="rounded-sm bg-primary/15 px-0.5 text-foreground">{evidence.match}</mark>
      {evidence.after}
    </p>
  );
}

/** What the checks found, under a fact's value: the badge, and what a second reading read instead. */
export function CheckSummary({ fact }: { fact: ReviewFact }) {
  const t = useTranslations("facts.checks");
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      <CheckBadge status={fact.checkStatus} personOnly={fact.secondVerdict === "skipped"} />
      {fact.checkStatus === "disagreed" && (
        <span className="text-xs text-muted-foreground">{fact.secondValue ? t("readAs", { value: fact.secondValue }) : t("notFoundAgain")}</span>
      )}
    </span>
  );
}

const asRow = (fact: ReviewFact): FactRow => ({
  id: fact.id,
  subject: fact.subject,
  attribute: fact.attribute,
  value_text: fact.valueText,
  page: fact.page,
  status: fact.status,
  edited: fact.edited,
});

/**
 * One tab of the Facts page. Owners and editors confirm, reject or correct
 * each fact in its row; on "Needs a person" the facts both checks agreed on
 * can also be selected and confirmed together.
 */
export function ReviewTable({ workspace, facts, tab, canEdit }: { workspace: string; facts: ReviewFact[]; tab: FactTab; canEdit: boolean }) {
  const t = useTranslations("facts");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const agreed = facts.filter((fact) => fact.checkStatus === "agreed" && fact.status === "extracted");
  const selectable = canEdit && tab === "needs-person" && agreed.length > 0;
  const chosen = agreed.filter((fact) => selected.has(fact.id));

  // Confirmed or rejected rows leave this tab; focus goes to the list rather than falling to the page.
  const focusList = () => requestAnimationFrame(() => document.getElementById("facts-tab-title")?.focus());
  const focusEdit = (id: string) =>
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-edit-fact="${id}"]`)?.focus());

  const [, confirmMany, confirming] = useActionState(async (previous: FactsActionState, formData: FormData) => {
    const result = await reach(() => confirmAgreedFacts(previous, formData));
    if (!result) toast.error(network("network"));
    else if (result.error) toast.error(result.error === "notAllowed" ? t("review.readOnly") : common("unexpectedError"));
    else {
      toast.success(t("bulk.done", { count: result.count ?? 0 }));
      setSelected(new Set());
      focusList();
    }
    return result ?? previous;
  }, {});

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const columns = (selectable ? 1 : 0) + 3 + (canEdit ? 1 : 0);

  return (
    <div className="flex flex-col gap-3">
      {selectable && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => confirmMany(data));
          }}
          className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3"
          data-testid="bulk-confirm"
        >
          <input type="hidden" name="workspace" value={workspace} />
          {chosen.map((fact) => (
            <input key={fact.id} type="hidden" name="fact" value={fact.id} />
          ))}
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t("bulk.help")}</p>
          {chosen.length === agreed.length ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              {t("bulk.clear")}
            </Button>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setSelected(new Set(agreed.map((fact) => fact.id)))}>
              {t("bulk.selectAgreed")}
            </Button>
          )}
          <Button type="submit" size="sm" disabled={chosen.length === 0 || confirming}>
            {t("bulk.confirm", { count: chosen.length })}
          </Button>
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="facts-table">
          <caption className="sr-only">{t(`review.tabs.${tab}`)}</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              {selectable && (
                <th scope="col" className="w-10 px-3 py-2.5">
                  <span className="sr-only">{t("bulk.selectAgreed")}</span>
                </th>
              )}
              <th scope="col" className="px-3 py-2.5 font-medium">{t("columns.subject")}</th>
              <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">{t("columns.attribute")}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t("columns.value")}</th>
              {canEdit && (
                <th scope="col" className="px-3 py-2.5">
                  <span className="sr-only">{t("columns.actions")}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y">
            {facts.map((fact) => {
              const row = asRow(fact);
              const label = { subject: fact.subject, value: fact.valueText };
              const where = t("review.where", { source: fact.source.title, where: fact.page ? t("page", { page: fact.page }) : t("noPage") });
              if (editing === fact.id) {
                return (
                  <tr key={fact.id}>
                    <td colSpan={columns} className="px-3 py-2">
                      <EditRow
                        workspace={workspace}
                        fact={row}
                        onDone={() => {
                          setEditing(null);
                          focusEdit(fact.id);
                        }}
                      />
                    </td>
                  </tr>
                );
              }
              return (
                <tr
                  key={fact.id}
                  className={cn("align-top", fact.status === "rejected" && "text-muted-foreground")}
                  data-testid="fact-row"
                  data-status={fact.status}
                  data-check={fact.checkStatus}
                  data-value={fact.valueText}
                >
                  {selectable && (
                    <td className="px-3 py-3">
                      {fact.checkStatus === "agreed" && (
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={selected.has(fact.id)}
                          onChange={(event) => toggle(fact.id, event.target.checked)}
                          aria-label={t("bulk.select", label)}
                        />
                      )}
                    </td>
                  )}
                  <td className="min-w-0 px-3 py-3">
                    <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{fact.subject}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground md:hidden">{t(`attributes.${fact.attribute}`)}</span>
                    <Link
                      href={`/${workspace}/library/${fact.source.id}`}
                      className="mt-0.5 block truncate text-xs text-muted-foreground underline-offset-4 hover:underline"
                      title={where}
                    >
                      {where}
                    </Link>
                  </td>
                  <td className="hidden px-3 py-3 whitespace-nowrap md:table-cell">{t(`attributes.${fact.attribute}`)}</td>
                  <td className="min-w-0 px-3 py-3">
                    <span className={cn("[overflow-wrap:anywhere]", fact.status === "rejected" && "line-through")}>{fact.valueText}</span>{" "}
                    {fact.edited && <Badge variant="outline">{t("edited")}</Badge>}
                    <CheckSummary fact={fact} />
                    {fact.evidence && <EvidenceQuote evidence={fact.evidence} label={t("checks.inText")} />}
                  </td>
                  {canEdit && (
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap justify-end gap-1">
                        <StatusButton workspace={workspace} fact={row} to="confirmed" label={t("confirmFact", label)} onDone={focusList}>
                          <CheckIcon aria-hidden />
                          <span className="hidden lg:inline">{t("confirm")}</span>
                        </StatusButton>
                        <StatusButton workspace={workspace} fact={row} to="rejected" label={t("rejectFact", label)} onDone={focusList}>
                          <XIcon aria-hidden />
                          <span className="hidden lg:inline">{t("reject")}</span>
                        </StatusButton>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={t("editFact", label)}
                          onClick={() => setEditing(fact.id)}
                          data-edit-fact={fact.id}
                        >
                          <PencilIcon aria-hidden />
                          <span className="hidden lg:inline">{t("edit")}</span>
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
