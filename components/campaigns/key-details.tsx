"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { isMentioned, needsYes, pickDetails, SWITCHABLE, type Brief } from "@/lib/campaigns/key-details";
import type { KeyDetail } from "@/lib/campaigns/queries";
import { editFact, setFactStatus } from "@/lib/library/actions";
import { reach } from "@/lib/reach";
import { cn } from "cn";

/** Kinds that read better with a word after the subject, as in "Pasta Weekends start · December 7". */
const LABELLED = ["price", "discount", "promo_start_date", "promo_end_date", "terms", "contact", "location", "hours"] as const;
type Labelled = (typeof LABELLED)[number];

/**
 * The details the posts may mention, from the chosen material. The ones that
 * fit what the person typed come first; the rest wait behind "Show all
 * details". Each has one switch, and a switched-on price or date nobody
 * confirmed asks "Is this right?" in its own row.
 */
/** Characters with a meaning in a regular expression, escaped where a word is matched whole. */
const SPECIAL = new Set([..."\\^.*+?()[]{}|/$"]);

export function KeyDetails({
  workspace,
  details,
  brief,
  keyFacts,
  excludedFacts,
  excludedAttributes,
  unreadable,
  onExcludedFacts,
  onExcludedAttributes,
  onConfirmed,
  onEdited,
}: {
  workspace: string;
  /** The readable details of the chosen material. */
  details: KeyDetail[];
  brief: Brief;
  /** The AI's pick of the details most worth mentioning, most important first. */
  keyFacts: string[];
  excludedFacts: string[];
  excludedAttributes: string[];
  /** How many details could not be read and are left out. */
  unreadable: number;
  onExcludedFacts: (ids: string[]) => void;
  onExcludedAttributes: (attributes: string[]) => void;
  onConfirmed: (id: string) => void;
  onEdited: (id: string, value: string) => void;
}) {
  const t = useTranslations("campaigns.form.details");
  const [all, setAll] = useState(false);
  // Rows the person worked on stay in view while they keep typing above.
  const [pinned, setPinned] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [pending, start] = useTransition();

  const { shown, rest } = useMemo(
    // A row being edited stays where it is: pinned only if it is already among those shown.
    () => pickDetails(details, brief, keyFacts, pinned),
    [details, brief, keyFacts, pinned],
  );
  const visible = all ? [...shown, ...rest] : shown;
  const attributes = SWITCHABLE.filter((attribute) => details.some((detail) => detail.attribute === attribute));
  const waiting = visible.filter((detail) => needsYes(detail, excludedFacts, excludedAttributes)).length;

  const pin = (id: string) => {
    if (shown.some((detail) => detail.id === id)) setPinned((current) => (current.includes(id) ? current : [...current, id]));
  };
  const toggleFact = (id: string, on: boolean) => {
    pin(id);
    onExcludedFacts(on ? excludedFacts.filter((other) => other !== id) : [...excludedFacts, id]);
  };
  const toggleAttribute = (attribute: string, on: boolean) =>
    onExcludedAttributes(on ? excludedAttributes.filter((other) => other !== attribute) : [...excludedAttributes, attribute]);

  /** "Yes": the person confirms the detail, as the Facts page does. */
  const confirm = (detail: KeyDetail) =>
    start(async () => {
      pin(detail.id);
      const data = new FormData();
      data.set("workspace", workspace);
      data.set("fact", detail.id);
      data.set("status", "confirmed");
      const result = await reach(() => setFactStatus({}, data));
      if (!result?.ok) {
        toast.error(t("saveFailed"));
        return;
      }
      onConfirmed(detail.id);
    });

  /** A corrected value is also a confirmed one. */
  const save = (detail: KeyDetail, value: string) =>
    start(async () => {
      const typed = value.trim();
      if (!typed) return;
      const data = new FormData();
      data.set("workspace", workspace);
      data.set("fact", detail.id);
      data.set("subject", detail.subject);
      data.set("value", typed);
      const result = await reach(() => editFact({}, data));
      if (!result?.ok) {
        toast.error(t("saveFailed"));
        return;
      }
      onEdited(detail.id, typed);
      onConfirmed(detail.id);
      setEditing(null);
    });

  if (details.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("none")}
        {unreadable > 0 && ` ${t("unreadable", { count: unreadable })}`}
      </p>
    );
  }

  const label = (detail: KeyDetail) => {
    if (!(LABELLED as readonly string[]).includes(detail.attribute)) return null;
    const word = t(`kind.${detail.attribute as Labelled}`);
    // A whole word only: "Pasta Weekends" says nothing about an end.
    const escaped = [...word.toLowerCase()].map((char) => (SPECIAL.has(char) ? "\\" + char : char)).join("");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u").test(detail.subject.toLowerCase()) ? null : word;
  };

  return (
    <div className="flex flex-col gap-3" data-testid="key-details">
      {attributes.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-2" role="group" aria-label={t("kinds")}>
          {attributes.map((attribute) => (
            <label key={attribute} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!excludedAttributes.includes(attribute)}
                onChange={(event) => toggleAttribute(attribute, event.target.checked)}
                className="accent-primary"
                data-testid={`mention-${attribute}`}
              />
              {t(`mention.${attribute}`)}
            </label>
          ))}
        </div>
      )}
      {visible.length > 0 && (
        <ul className="flex flex-col divide-y rounded-md border">
          {visible.map((detail) => {
            const on = isMentioned(detail, excludedFacts, excludedAttributes);
            const kindOff = excludedAttributes.includes(detail.attribute);
            const kind = label(detail);
            const asking = needsYes(detail, excludedFacts, excludedAttributes);
            const edit = editing?.id === detail.id ? editing : null;
            return (
              <li key={detail.id} className="flex items-start gap-3 px-3 py-2.5 text-sm" data-testid="key-detail">
                <Switch
                  size="sm"
                  className="mt-0.5"
                  aria-label={t("mentionThis", { subject: detail.subject })}
                  checked={on}
                  disabled={kindOff}
                  onCheckedChange={(checked) => toggleFact(detail.id, checked)}
                />
                <div className={cn("flex min-w-0 flex-1 flex-col gap-1.5 transition-opacity", !on && "opacity-60")}>
                  <p className="break-words">
                    <span className="font-medium">{detail.subject}</span>
                    {kind && <span className="text-muted-foreground"> {kind}</span>}
                    {!edit && (
                      <>
                        <span aria-hidden className="text-muted-foreground">
                          {" · "}
                        </span>
                        <span>{detail.value}</span>
                      </>
                    )}
                  </p>
                  {edit ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        // No name: this value is saved on its own, not sent with the campaign.
                        aria-label={t("newValue", { subject: detail.subject })}
                        value={edit.value}
                        maxLength={2000}
                        autoFocus
                        className="h-8 max-w-xs flex-1"
                        onChange={(event) => setEditing({ id: detail.id, value: event.target.value })}
                        onKeyDown={(event) => {
                          // Enter would otherwise send the whole campaign form. Not while a
                          // Korean or Japanese word is still being composed, nor twice.
                          if (event.key === "Enter") {
                            event.preventDefault();
                            if (event.nativeEvent.isComposing || pending || !edit.value.trim()) return;
                            save(detail, edit.value);
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            setEditing(null);
                          }
                        }}
                      />
                      <Button type="button" size="sm" disabled={pending || !edit.value.trim()} onClick={() => save(detail, edit.value)}>
                        {t("save")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        {t("cancel")}
                      </Button>
                    </div>
                  ) : (
                    asking && (
                      <div className="flex flex-wrap items-center gap-2" data-testid="detail-ask">
                        <span className="text-muted-foreground">{t("ask")}</span>
                        <Button type="button" size="xs" disabled={pending} onClick={() => confirm(detail)}>
                          {t("yes")}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={pending}
                          onClick={() => {
                            pin(detail.id);
                            setEditing({ id: detail.id, value: detail.value });
                          }}
                        >
                          {t("change")}
                        </Button>
                        <Button type="button" size="xs" variant="ghost" disabled={pending} onClick={() => toggleFact(detail.id, false)}>
                          {t("leaveOut")}
                        </Button>
                      </div>
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {rest.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
          data-testid="all-details"
        >
          {all ? t("fewer") : t("showAll", { count: shown.length + rest.length })}
        </Button>
      )}
      {(waiting > 0 || unreadable > 0) && (
        <p className="text-xs text-muted-foreground" role="status">
          {waiting > 0 && t("waiting", { count: waiting })}
          {waiting > 0 && unreadable > 0 && " "}
          {unreadable > 0 && t("unreadable", { count: unreadable })}
        </p>
      )}
    </div>
  );
}
