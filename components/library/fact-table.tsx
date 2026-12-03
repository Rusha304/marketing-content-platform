"use client";

import { CheckIcon, PencilIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckBadge } from "@/components/facts/check-badge";
import type { FactCheckStatus } from "@/lib/facts/crosscheck";
import { editFact, setFactStatus, type FormResult } from "@/lib/library/actions";
import { cn } from "cn";

export interface FactRow {
  id: string;
  subject: string;
  attribute: string;
  value_text: string;
  page: number | null;
  status: "extracted" | "confirmed" | "rejected";
  edited: boolean;
  /** What the independent checks found; shown beside the status. */
  check_status?: FactCheckStatus;
  /** What the second reading said: "skipped" when no check can read this kind of fact. */
  second_verdict?: string | null;
}

function useFailureToast(state: FormResult) {
  const t = useTranslations();
  useEffect(() => {
    if (state.error === "notAllowed") toast.error(t("library.readOnly"));
    else if (state.error === "unexpected") toast.error(t("common.unexpectedError"));
  }, [state, t]);
}

export function StatusButton({
  workspace,
  fact,
  to,
  label,
  children,
  onDone,
}: {
  workspace: string;
  fact: FactRow;
  to: "confirmed" | "rejected";
  label: string;
  children: React.ReactNode;
  /** After the server confirmed the change: where focus should go, as the row may leave the list. */
  onDone?: () => void;
}) {
  const [state, action, pending] = useActionState(setFactStatus, {});
  useFailureToast(state);
  useEffect(() => {
    if (state.ok) onDone?.();
  }, [state, onDone]);
  const active = fact.status === to;
  return (
    <form action={action}>
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="fact" value={fact.id} />
      {/* Pressing an active state again sends the fact back to review. */}
      <input type="hidden" name="status" value={active ? "extracted" : to} />
      <Button
        type="submit"
        size="sm"
        variant={active ? "secondary" : "outline"}
        aria-pressed={active}
        aria-label={label}
        disabled={pending}
      >
        {children}
      </Button>
    </form>
  );
}

export function EditRow({ workspace, fact, onDone }: { workspace: string; fact: FactRow; onDone: () => void }) {
  const t = useTranslations("facts");
  const [state, action, pending] = useActionState(editFact, {});
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  useFailureToast(state);
  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    if (state.ok) onDone();
  }, [state, onDone]);

  return (
    <form
      action={action}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDone();
        }
      }}
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
    >
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="fact" value={fact.id} />
      <div className="flex flex-1 flex-col gap-1">
        <Label htmlFor={`${id}-subject`} className="text-xs">
          {t("subjectLabel")}
        </Label>
        <Input ref={first} id={`${id}-subject`} name="subject" defaultValue={fact.subject} maxLength={300} required />
      </div>
      <div className="flex flex-[2] flex-col gap-1">
        <Label htmlFor={`${id}-value`} className="text-xs">
          {t("valueLabel")}
        </Label>
        <Input id={`${id}-value`} name="value" defaultValue={fact.value_text} maxLength={2000} required />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
      {state.error === "invalid" && <p className="text-xs text-destructive">{t("invalid")}</p>}
    </form>
  );
}

export function FactTable({ workspace, facts, canEdit }: { workspace: string; facts: FactRow[]; canEdit: boolean }) {
  const t = useTranslations("facts");
  const [editing, setEditing] = useState<string | null>(null);
  const reviewed = facts.filter((fact) => fact.status !== "extracted").length;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
        {t("reviewed", { reviewed, total: facts.length })}
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{t("columns.subject")}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("columns.attribute")}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("columns.value")}</th>
              <th scope="col" className="px-3 py-2 font-medium whitespace-nowrap">{t("columns.where")}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t("columns.status")}</th>
              {canEdit && <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">{t("columns.actions")}</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y">
            {facts.map((fact) => {
              const label = { subject: fact.subject, value: fact.value_text };
              return editing === fact.id ? (
                <tr key={fact.id}>
                  <td colSpan={canEdit ? 6 : 5} className="px-3 py-2">
                    <EditRow workspace={workspace} fact={fact} onDone={() => setEditing(null)} />
                  </td>
                </tr>
              ) : (
                <tr
                  key={fact.id}
                  data-testid="fact-row"
                  data-status={fact.status}
                  className={cn("align-top", fact.status === "rejected" && "text-muted-foreground")}
                >
                  <td className="max-w-48 px-3 py-2">
                    <span className="line-clamp-2">{fact.subject}</span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{t(`attributes.${fact.attribute}` as "attributes.price")}</td>
                  <td className="max-w-72 px-3 py-2">
                    <span className={cn("break-words", fact.status === "rejected" && "line-through")}>{fact.value_text}</span>{" "}
                    {fact.edited && <Badge variant="outline">{t("edited")}</Badge>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                    {fact.page ? t("page", { page: fact.page }) : t("noPage")}
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex flex-col items-start gap-1">
                      <span className="whitespace-nowrap">{t(`status.${fact.status}`)}</span>
                      {fact.check_status && fact.status === "extracted" && (
                        <CheckBadge status={fact.check_status} personOnly={fact.second_verdict === "skipped"} />
                      )}
                    </span>
                  </td>
                  {canEdit && (
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <StatusButton workspace={workspace} fact={fact} to="confirmed" label={t("confirmFact", label)}>
                          <CheckIcon aria-hidden />
                          <span className="hidden md:inline">{t("confirm")}</span>
                        </StatusButton>
                        <StatusButton workspace={workspace} fact={fact} to="rejected" label={t("rejectFact", label)}>
                          <XIcon aria-hidden />
                          <span className="hidden md:inline">{t("reject")}</span>
                        </StatusButton>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={t("editFact", label)}
                          onClick={() => setEditing(fact.id)}
                        >
                          <PencilIcon aria-hidden />
                          <span className="hidden md:inline">{t("edit")}</span>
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
