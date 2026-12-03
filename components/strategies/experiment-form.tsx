"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useId, useTransition } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { endExperiment, startExperiment, type ExperimentFormState } from "@/lib/analytics/strategy-actions";
import { CONTENT_TYPES, TONES } from "@/lib/analytics/taxonomy";
import { CHANNELS, DESIRED_ACTIONS, MAX_SOURCES, OBJECTIVES } from "@/lib/campaigns/model";
import { reach } from "@/lib/reach";
import { CONTENT_TYPE_COLOR } from "@/lib/ui/palette";

export interface SourceOption {
  id: string;
  title: string;
  url: string | null;
  factCount: number;
}

/**
 * "Run as experiment": the campaign brief once, and the content types to test.
 * Each type becomes its own campaign, written the usual way.
 */
export function ExperimentForm({ workspace, sources, defaultLanguage }: { workspace: string; sources: SourceOption[]; defaultLanguage: string }) {
  const t = useTranslations("strategies.experiments");
  const campaigns = useTranslations("campaigns");
  const types = useTranslations("contentTypes");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const id = useId();
  const [state, action, pending] = useActionState(async (previous: ExperimentFormState, formData: FormData) => {
    const result = await reach(() => startExperiment(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    return result;
  }, {});

  return (
    <details className="rounded-xl border bg-card" open={sources.length > 0 ? undefined : undefined}>
      <summary className="cursor-pointer px-5 py-4 font-medium">{t("new")}</summary>
      <form
        className="flex max-w-2xl flex-col gap-5 border-t px-5 py-5"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(() => action(data));
        }}
        data-testid="experiment-form"
      >
        <input type="hidden" name="workspace" value={workspace} />
        {CONTENT_TYPES.map((type) => (
          <input key={type} type="hidden" name={`armLabel-${type}`} value={types(`types.${type}`)} />
        ))}
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`}>{t("name")}</Label>
          <Input id={`${id}-name`} name="name" required maxLength={100} />
        </div>
        <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-arms-help`}>
          <legend className="mb-1 text-sm font-medium">{t("arms")}</legend>
          <p id={`${id}-arms-help`} className="text-xs text-muted-foreground">
            {t("armsHelp")}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {CONTENT_TYPES.map((type) => (
              <label key={type} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="arms" value={type} className="accent-primary" />
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: CONTENT_TYPE_COLOR[type] }} />
                {types(`types.${type}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-audience`}>{campaigns("form.audience")}</Label>
          <Input id={`${id}-audience`} name="audience" required maxLength={500} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-objective`}>{campaigns("form.objective")}</Label>
            <NativeSelect id={`${id}-objective`} name="objective" defaultValue="awareness">
              {OBJECTIVES.map((objective) => (
                <option key={objective} value={objective}>
                  {campaigns(`form.objectives.${objective}`)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-action`}>{campaigns("form.action")}</Label>
            <NativeSelect id={`${id}-action`} name="desiredAction" defaultValue="learn_more">
              {DESIRED_ACTIONS.map((value) => (
                <option key={value} value={value}>
                  {campaigns(`form.actions.${value}`)}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-details`}>{campaigns("form.objectiveDetails")}</Label>
          <Textarea id={`${id}-details`} name="objectiveDetails" maxLength={500} rows={2} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-link`}>{campaigns("form.link")}</Label>
          <Input id={`${id}-link`} name="targetUrl" type="url" inputMode="url" placeholder="https://" maxLength={2048} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-message`}>{campaigns("form.keyMessage")}</Label>
          <Textarea id={`${id}-message`} name="keyMessage" maxLength={500} rows={2} />
        </div>
        <div className="flex flex-col gap-2 sm:max-w-xs">
          <Label htmlFor={`${id}-tone`}>{types("tone")}</Label>
          <NativeSelect id={`${id}-tone`} name="tone" defaultValue="">
            <option value="">{types("noTone")}</option>
            {TONES.map((tone) => (
              <option key={tone} value={tone}>
                {types(`tones.${tone}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{campaigns("form.channels")}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {CHANNELS.map((channel) => (
              <label key={channel} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="channels" value={channel} defaultChecked className="accent-primary" />
                {campaigns(`channels.${channel}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{campaigns("form.languages")}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {["en", "ko"].map((tag) => (
              <label key={tag} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="languages" value={tag} defaultChecked={tag === (defaultLanguage === "ko" ? "ko" : "en")} className="accent-primary" />
                {common(`languages.${tag as "en"}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{campaigns("form.sources")}</legend>
          {sources.length > MAX_SOURCES && <p className="text-xs text-muted-foreground">{campaigns("form.sourcesLimit")}</p>}
          {sources.length === 0 ? (
            <p className="text-sm text-muted-foreground">{campaigns("form.noSources")}</p>
          ) : (
            <ul className="flex max-h-60 flex-col divide-y overflow-y-auto rounded-md border">
              {sources.map((source) => (
                <li key={source.id}>
                  <label className="flex items-center gap-3 px-3 py-2 text-sm">
                    <input type="checkbox" name="sources" value={source.id} defaultChecked={sources.length <= MAX_SOURCES} className="accent-primary" />
                    <span className="min-w-0 flex-1 truncate" title={source.title || source.url || ""}>
                      {source.title || source.url}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {state.error && (
          <Alert variant="destructive">
            <AlertDescription>{t(`errors.${state.error}`)}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" className="self-start" disabled={pending}>
          {pending ? t("starting") : t("start")}
        </Button>
      </form>
    </details>
  );
}

export function EndExperiment({ workspace, experiment }: { workspace: string; experiment: string }) {
  const t = useTranslations("strategies.experiments");
  const network = useTranslations("library.fileErrors");
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await reach(() => endExperiment(workspace, experiment));
          if (!result) return void toast.error(network("network"));
          if (result.error) return void toast.error(t(`errors.${result.error === "notAllowed" ? "notAllowed" : "unexpected"}`));
          toast.success(t("ended"));
        })
      }
    >
      {t("end")}
    </Button>
  );
}
