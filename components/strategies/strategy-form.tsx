"use client";

import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DAYPARTS } from "@/lib/analytics/measure";
import { deleteStrategy, saveStrategy, type StrategyActionState } from "@/lib/analytics/strategy-actions";
import { MEDIA_KINDS } from "@/lib/analytics/strategy";
import { CONTENT_TYPES, TONES } from "@/lib/analytics/taxonomy";
import { CHANNELS } from "@/lib/campaigns/model";
import { reach } from "@/lib/reach";

function useStrategyAction(run: (previous: StrategyActionState, formData: FormData) => Promise<StrategyActionState>, success: string, done?: () => void) {
  const t = useTranslations("strategies.saved.errors");
  const network = useTranslations("library.fileErrors");
  const [state, action, pending] = useActionState(async (previous: StrategyActionState, formData: FormData) => {
    const result = await reach(() => run(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    return result;
  }, {});
  useEffect(() => {
    if (state.ok) {
      toast.success(success);
      done?.();
    } else if (state.error) toast.error(t(state.error === "rateLimited" ? "unexpected" : state.error));
    // done is stable enough: it only resets a form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, success, t]);
  return [state, action, pending] as const;
}

/** A new strategy: a name and, per dimension, the values it keeps (none ticked means any). */
export function StrategyForm({ workspace, languages }: { workspace: string; languages: string[] }) {
  const t = useTranslations("strategies.saved");
  const types = useTranslations("contentTypes");
  const kinds = useTranslations("insights.mediaKinds");
  const dayparts = useTranslations("insights.dayparts");
  const channels = useTranslations("campaigns.channels");
  const locale = useLocale();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [, action, pending] = useStrategyAction(saveStrategy, t("saved"), () => form.current?.reset());
  const names = new Intl.DisplayNames([locale], { type: "language", fallback: "code" });
  const day = (weekday: number) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + weekday)));
  const groups: { key: string; options: { value: string; label: string }[] }[] = [
    { key: "contentTypes", options: CONTENT_TYPES.map((value) => ({ value, label: types(`types.${value}`) })) },
    { key: "mediaKinds", options: MEDIA_KINDS.map((value) => ({ value, label: kinds(value) })) },
    { key: "languages", options: languages.map((value) => ({ value, label: names.of(value) ?? value })) },
    { key: "providers", options: CHANNELS.map((value) => ({ value, label: channels(value) })) },
    { key: "weekdays", options: [1, 2, 3, 4, 5, 6, 0].map((value) => ({ value: String(value), label: day(value) })) },
    { key: "dayparts", options: DAYPARTS.map((value) => ({ value, label: dayparts(value) })) },
    { key: "tones", options: TONES.map((value) => ({ value, label: types(`tones.${value}`) })) },
  ].filter((group) => group.options.length > 0);

  return (
    <details className="group rounded-lg border">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{t("new")}</summary>
      <form
        ref={form}
        className="flex flex-col gap-4 border-t px-4 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(() => action(data));
        }}
        data-testid="strategy-form"
      >
        <input type="hidden" name="workspace" value={workspace} />
        <div className="flex flex-col gap-2 sm:max-w-sm">
          <Label htmlFor={`${id}-name`}>{t("name")}</Label>
          <Input id={`${id}-name`} name="name" required maxLength={80} />
        </div>
        {groups.map((group) => (
          <fieldset key={group.key} className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">
              {t(`dimensions.${group.key as "contentTypes"}`)} <span className="font-normal text-muted-foreground">({t("anything")})</span>
            </legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {group.options.map((option) => (
                <label key={option.value} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name={group.key} value={option.value} className="accent-primary" />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <Button type="submit" className="self-start" disabled={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
      </form>
    </details>
  );
}

/** Deletes a strategy after asking, with focus on Cancel. */
export function DeleteStrategy({ workspace, strategy, name }: { workspace: string; strategy: string; name: string }) {
  const t = useTranslations("strategies.saved");
  const common = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [, action, pending] = useStrategyAction(deleteStrategy, t("deleted"), () => setOpen(false));
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        {t("delete")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteConfirm", { name })}</DialogTitle>
            <DialogDescription className="sr-only">{t("deleteConfirm", { name })}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              startTransition(() => action(data));
            }}
          >
            <input type="hidden" name="workspace" value={workspace} />
            <input type="hidden" name="strategy" value={strategy} />
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" autoFocus />}>{common("cancel")}</DialogClose>
              <Button type="submit" variant="destructive" disabled={pending}>
                {t("delete")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
