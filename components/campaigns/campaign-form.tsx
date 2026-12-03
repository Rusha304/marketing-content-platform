"use client";

import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { ContentTypeFields } from "@/components/campaigns/content-type-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { createCampaign, type CampaignFormState } from "@/lib/campaigns/actions";
import type { ContentType, Tone } from "@/lib/analytics/taxonomy";
import { canonicalLanguage, CHANNELS, CONTENT_LANGUAGES, DESIRED_ACTIONS, MAX_LANGUAGES, MAX_SOURCES, OBJECTIVES, type Channel } from "@/lib/campaigns/model";
import { reach } from "@/lib/reach";
import { cn } from "cn";

export interface SourceOption {
  id: string;
  title: string;
  url: string | null;
  factCount: number;
}

const BUILT_IN: readonly string[] = CONTENT_LANGUAGES;

/** What a recommendation fills in: the person can change all of it. */
export interface CampaignPrefill {
  recommendation: string;
  subject: string;
  contentType: ContentType | null;
  tone: Tone | null;
  languages: string[] | null;
  channels: Channel[] | null;
  slots: string | null;
}

export function CampaignForm({
  workspace,
  sources,
  defaultLanguage,
  prefill = null,
}: {
  workspace: string;
  sources: SourceOption[];
  defaultLanguage: string;
  prefill?: CampaignPrefill | null;
}) {
  const t = useTranslations("campaigns");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const locale = useLocale();
  const id = useId();
  const [chosen, setChosen] = useState<string[]>(
    prefill?.languages
      ? prefill.languages.filter((tag) => BUILT_IN.includes(tag))
      : BUILT_IN.includes(defaultLanguage)
        ? [defaultLanguage]
        : ["en"],
  );
  // A recommendation's language that is not a built-in choice goes in the field for other languages.
  const [others, setOthers] = useState(prefill?.languages?.filter((tag) => !BUILT_IN.includes(tag)).join(", ") ?? "");
  const [first, setFirst] = useState(chosen[0]!);
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "language" }), [locale]);
  const nameOf = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };

  // Every language the campaign will be written in, for the "write first in" choice.
  const all = [
    ...chosen,
    ...others
      .split(/[,\s]+/)
      .map(canonicalLanguage)
      .filter((tag): tag is string => tag !== null),
  ].filter((tag, i, list) => list.indexOf(tag) === i);
  const firstChoice = all.includes(first) ? first : all[0];

  const [state, action, pending] = useActionState(async (previous: CampaignFormState, formData: FormData) => {
    const result = await reach(() => createCampaign(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    return result;
  }, {});

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
      className="flex max-w-2xl flex-col gap-6"
    >
      <input type="hidden" name="workspace" value={workspace} />
      {prefill && (
        <Alert data-testid="from-recommendation">
          <AlertDescription>
            {t("form.fromRecommendation", { subject: prefill.subject })}
            {prefill.slots && ` ${t("form.suggestedSlots", { times: prefill.slots })}`}
          </AlertDescription>
          <input type="hidden" name="recommendation" value={prefill.recommendation} />
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-name`}>{t("form.name")}</Label>
        <Input id={`${id}-name`} name="name" required maxLength={120} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-audience`}>{t("form.audience")}</Label>
        <Input id={`${id}-audience`} name="audience" required maxLength={500} aria-describedby={`${id}-audience-help`} />
        <p id={`${id}-audience-help`} className="text-xs text-muted-foreground">
          {t("form.audienceHelp")}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-objective`}>{t("form.objective")}</Label>
          <NativeSelect id={`${id}-objective`} name="objective" defaultValue="promotion">
            {OBJECTIVES.map((objective) => (
              <option key={objective} value={objective}>
                {t(`form.objectives.${objective}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-action`}>{t("form.action")}</Label>
          <NativeSelect id={`${id}-action`} name="desiredAction" defaultValue="learn_more">
            {DESIRED_ACTIONS.map((action) => (
              <option key={action} value={action}>
                {t(`form.actions.${action}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-details`}>{t("form.objectiveDetails")}</Label>
        <Textarea id={`${id}-details`} name="objectiveDetails" maxLength={500} rows={2} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-link`}>{t("form.link")}</Label>
        <Input
          id={`${id}-link`}
          name="targetUrl"
          type="url"
          inputMode="url"
          placeholder="https://"
          maxLength={2048}
          aria-describedby={`${id}-link-help`}
        />
        <p id={`${id}-link-help`} className="text-xs text-muted-foreground">
          {t("form.linkHelp")}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-message`}>{t("form.keyMessage")}</Label>
        <Textarea id={`${id}-message`} name="keyMessage" maxLength={500} rows={2} />
      </div>

      <ContentTypeFields defaultType={prefill?.contentType ?? null} defaultTone={prefill?.tone ?? null} />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("form.channels")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {CHANNELS.map((channel) => (
            <label key={channel} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="channels" value={channel} defaultChecked={prefill?.channels ? prefill.channels.includes(channel) : true} className="accent-primary" />
              {t(`channels.${channel}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-languages-help`}>
        <legend className="mb-1 text-sm font-medium">{t("form.languages")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {BUILT_IN.map((tag) => (
            <label key={tag} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="languages"
                value={tag}
                checked={chosen.includes(tag)}
                // Five at most: one more can be chosen only after one is removed.
                disabled={!chosen.includes(tag) && all.length >= MAX_LANGUAGES}
                onChange={(event) =>
                  setChosen((current) => (event.target.checked ? [...current, tag] : current.filter((other) => other !== tag)))
                }
                className="accent-primary"
              />
              {nameOf(tag)}
            </label>
          ))}
        </div>
        <p id={`${id}-languages-help`} className="text-xs text-muted-foreground">
          {t("form.languagesHelp")} {t("form.languagesLimit", { max: MAX_LANGUAGES })}
        </p>
        {all.length >= MAX_LANGUAGES && (
          <p
            className={cn("text-xs", all.length > MAX_LANGUAGES ? "text-destructive" : "text-muted-foreground")}
            role="status"
            data-testid="languages-full"
          >
            {all.length > MAX_LANGUAGES
              ? t("form.languagesOver", { count: all.length, over: all.length - MAX_LANGUAGES, max: MAX_LANGUAGES })
              : t("form.languagesFull", { count: all.length })}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-others`}>{t("form.otherLanguages")}</Label>
            <Input id={`${id}-others`} name="otherLanguages" value={others} onChange={(event) => setOthers(event.target.value)} placeholder="pt-BR, fr" />
          </div>
          {all.length > 1 && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-first`}>{t("form.firstLanguage")}</Label>
              <NativeSelect id={`${id}-first`} name="firstLanguage" value={firstChoice} onChange={(event) => setFirst(event.target.value)}>
                {all.slice(0, MAX_LANGUAGES).map((tag) => (
                  <option key={tag} value={tag}>
                    {nameOf(tag)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-sources-help`}>
        <legend className="mb-1 text-sm font-medium">{t("form.sources")}</legend>
        <p id={`${id}-sources-help`} className="text-xs text-muted-foreground">
          {t("form.sourcesHelp")}
          {sources.length > MAX_SOURCES && ` ${t("form.sourcesLimit")}`}
        </p>
        {sources.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("form.noSources")}</p>
        ) : (
          <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-md border">
            {sources.map((source) => (
              <li key={source.id}>
                <label className="flex items-center gap-3 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    name="sources"
                    value={source.id}
                    defaultChecked={sources.length <= MAX_SOURCES}
                    className="accent-primary"
                  />
                  <span className="min-w-0 flex-1 truncate" title={source.title || source.url || ""}>
                    {source.title || source.url}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {t("form.factCount", { count: source.factCount })}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>
            {state.error === "unexpected" ? common("unexpectedError") : t(`form.errors.${state.error}`)}
          </AlertDescription>
        </Alert>
      )}
      <Button type="submit" className="self-start" disabled={pending || all.length === 0}>
        {pending ? common("loading") : t("form.submit")}
      </Button>
    </form>
  );
}
