"use client";

import { CheckIcon, SparklesIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { FactAttributeName } from "@/lib/campaigns/model";
import type { KeyDetail } from "@/lib/campaigns/queries";
import { confirmAgreedFacts } from "@/lib/facts/actions";
import { reach } from "@/lib/reach";
import { cn } from "cn";

/** Kinds of detail the owner can switch off in one go. */
export const SWITCHABLE = ["price", "discount", "promo_start_date", "promo_end_date"] as const;

/** Details that, switched on, must be confirmed before the posts are written. */
const MUST_CONFIRM = new Set(["price", "discount", "promo_start_date", "promo_end_date"]);

const SHOWN = 12;

/**
 * The details the posts may mention, from the chosen sources. The owner
 * switches any detail (or every price, discount or date at once) off, and
 * confirms a switched-on price or date that still waits for a person, so
 * nothing stops the run halfway.
 */
export function KeyDetails({
  workspace,
  details,
  keyFacts,
  excludedFacts,
  excludedAttributes,
  onExcludedFacts,
  onExcludedAttributes,
  onConfirmed,
}: {
  workspace: string;
  details: KeyDetail[];
  /** The AI's pick of the details most worth mentioning, most important first. */
  keyFacts: string[];
  excludedFacts: string[];
  excludedAttributes: string[];
  onExcludedFacts: (ids: string[]) => void;
  onExcludedAttributes: (attributes: string[]) => void;
  onConfirmed: (ids: string[]) => void;
}) {
  const t = useTranslations("campaigns.form.details");
  const [all, setAll] = useState(false);
  const [pending, start] = useTransition();
  const rank = (id: string) => {
    const at = keyFacts.indexOf(id);
    return at === -1 ? Number.POSITIVE_INFINITY : at;
  };
  const ordered = [...details].sort((a, b) => rank(a.id) - rank(b.id));
  const shown = all ? ordered : ordered.slice(0, SHOWN);
  const attributes = [...new Set(details.map((detail) => detail.attribute))].filter((attribute) =>
    (SWITCHABLE as readonly string[]).includes(attribute),
  );
  const isOn = (detail: KeyDetail) => !excludedFacts.includes(detail.id) && !excludedAttributes.includes(detail.attribute);
  const blocking = details.filter((detail) => isOn(detail) && MUST_CONFIRM.has(detail.attribute) && (detail.state === "agreed" || detail.state === "check"));

  const toggleFact = (id: string, on: boolean) =>
    onExcludedFacts(on ? excludedFacts.filter((other) => other !== id) : [...excludedFacts, id]);
  const toggleAttribute = (attribute: string, on: boolean) =>
    onExcludedAttributes(on ? excludedAttributes.filter((other) => other !== attribute) : [...excludedAttributes, attribute]);

  const confirm = (ids: string[]) =>
    start(async () => {
      const data = new FormData();
      data.set("workspace", workspace);
      for (const id of ids) data.append("fact", id);
      const result = await reach(() => confirmAgreedFacts({}, data));
      if (!result || result.error) {
        toast.error(t("confirmFailed"));
        return;
      }
      onConfirmed(ids);
      toast.success(t("confirmed", { count: result.count ?? ids.length }));
    });

  if (details.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("none")}</p>;
  }

  const agreed = blocking.filter((detail) => detail.state === "agreed").map((detail) => detail.id);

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
              {t(`mention.${attribute as (typeof SWITCHABLE)[number]}`)}
            </label>
          ))}
        </div>
      )}
      <ul className="flex flex-col divide-y rounded-md border">
        {shown.map((detail) => {
          const on = isOn(detail);
          const kindOff = excludedAttributes.includes(detail.attribute);
          const key = keyFacts.includes(detail.id);
          return (
            <li key={detail.id} className={cn("flex items-start gap-3 px-3 py-2 text-sm transition-opacity", !on && "opacity-60")}>
              <input
                type="checkbox"
                aria-label={t("mentionThis", { subject: detail.subject })}
                checked={on}
                disabled={kindOff}
                onChange={(event) => toggleFact(detail.id, event.target.checked)}
                className="mt-1 accent-primary"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{detail.subject}</span>
                  <span className="text-xs text-muted-foreground">{t(`attribute.${detail.attribute as FactAttributeName}`)}</span>
                  {key && (
                    <Badge variant="secondary" className="gap-1">
                      <SparklesIcon aria-hidden className="size-3" />
                      {t("key")}
                    </Badge>
                  )}
                </span>
                <span className="break-words text-muted-foreground">{detail.value}</span>
              </div>
              <div className="shrink-0 pt-0.5">
                {detail.state === "confirmed" || detail.state === "usable" ? (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <CheckIcon aria-hidden className="size-3.5" />
                    {t("ready")}
                  </span>
                ) : detail.state === "agreed" ? (
                  <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => confirm([detail.id])}>
                    {t("confirm")}
                  </Button>
                ) : (
                  <Link href={`/${workspace}/facts`} className="text-xs underline underline-offset-2">
                    {t("check")}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {ordered.length > SHOWN && (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setAll((value) => !value)}>
          {all ? t("fewer") : t("more", { count: ordered.length - SHOWN })}
        </Button>
      )}
      {blocking.length > 0 && (
        <div className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm" role="status" data-testid="details-blocking">
          <span>{t("blocking", { count: blocking.length })}</span>
          <div className="flex flex-wrap gap-2">
            {agreed.length > 0 && (
              <Button type="button" size="sm" disabled={pending} onClick={() => confirm(agreed)}>
                {t("confirmAll", { count: agreed.length })}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onExcludedFacts([...new Set([...excludedFacts, ...blocking.map((detail) => detail.id)])])}
            >
              {t("leaveOut")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** How many switched-on details still wait for a person: the form waits for none. */
export function blockingCount(details: KeyDetail[], excludedFacts: string[], excludedAttributes: string[]): number {
  return details.filter(
    (detail) =>
      !excludedFacts.includes(detail.id) &&
      !excludedAttributes.includes(detail.attribute) &&
      MUST_CONFIRM.has(detail.attribute) &&
      (detail.state === "agreed" || detail.state === "check"),
  ).length;
}
