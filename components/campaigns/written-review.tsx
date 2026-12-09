"use client";

import { ArrowRightIcon, BookOpenCheckIcon, CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { chooseCampaignOption, type DesignWrittenState } from "@/lib/campaigns/actions";
import { splitPlaceholders } from "@/lib/facts/placeholders";
import { reach } from "@/lib/reach";
import { cn } from "cn";

export interface PostOption {
  angle: string;
  headline: string;
  caption: string;
  imageText: { headline: string; subline: string; cta: string; badge?: string | null };
}

/** Text with each {{confirm:...}} placeholder shown as the detail it waits for ("end date to confirm"). */
function Words({ text }: { text: string }) {
  const flags = useTranslations("campaigns.flags");
  return splitPlaceholders(text).map((part, i) =>
    "field" in part ? (
      <mark
        key={i}
        className="mx-0.5 rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
      >
        {flags("chip", { field: flags(`fields.${part.field}`) })}
      </mark>
    ) : (
      <span key={i}>{part.text}</span>
    ),
  );
}

/**
 * "Pick your post": a dialog over the progress panel, so the steps stay in
 * view. A campaign is one post: the writer offers a few takes on it, the
 * person picks one, and that one is written for every channel and designed.
 * It opens by itself; closed, a button in the progress panel opens it again.
 */
export function WrittenReview({
  workspace,
  campaign,
  canEdit,
  options,
  language,
}: {
  workspace: string;
  campaign: string;
  canEdit: boolean;
  options: PostOption[];
  /** The options' language, so they break lines and read aloud as it. */
  language: string;
}) {
  const t = useTranslations("campaigns.written");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const id = useId();
  const [open, setOpen] = useState(true);
  const [choice, setChoice] = useState(0);

  const [, choose, choosing] = useActionState(async (previous: DesignWrittenState, formData: FormData) => {
    const result = await reach(() => chooseCampaignOption(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    if (result.ok) {
      toast.success(t("started"));
      setOpen(false);
    } else if (result.error) toast.error(result.error === "unexpected" ? common("unexpectedError") : t(`errors.${result.error}`));
    return result;
  }, {});

  return (
    <>
      <Button type="button" size="sm" onClick={() => setOpen(true)} data-testid="open-written">
        <BookOpenCheckIcon aria-hidden />
        {t("reopen")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[min(88vh,52rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" data-testid="written-review">
          <DialogHeader className="gap-1 px-5 pt-5 pb-3">
            <DialogTitle className="text-lg font-medium">{t("title")}</DialogTitle>
            <DialogDescription>{t("help")}</DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              startTransition(() => choose(data));
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <input type="hidden" name="workspace" value={workspace} />
            <input type="hidden" name="campaign" value={campaign} />
            {/* The list scrolls in its own box: a fieldset will not shrink in a flex column, and would run under the button. */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">
            <fieldset className="min-w-0" disabled={!canEdit || choosing}>
              <legend className="sr-only">{t("title")}</legend>
              <div className="flex flex-col gap-3" lang={language}>
                {options.map((option, index) => {
                  const selected = choice === index;
                  return (
                    <label
                      key={index}
                      className={cn(
                        "relative flex cursor-pointer flex-col gap-2 rounded-lg border p-4 transition-colors duration-150 ease-(--ease-out) has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                        selected ? "border-primary bg-primary/5" : "hover:border-foreground/25",
                      )}
                      data-testid="post-option"
                      data-selected={selected}
                    >
                      <input type="radio" name="choice" value={index} checked={selected} onChange={() => setChoice(index)} className="sr-only" />
                      <span className="flex items-center justify-between gap-3 text-xs text-muted-foreground" lang="">
                        <span>
                          {t("option", { number: index + 1 })} · {option.angle}
                        </span>
                        <span
                          aria-hidden
                          className={cn(
                            "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150",
                            selected ? "border-primary bg-primary text-primary-foreground" : "border-foreground/25",
                          )}
                        >
                          {selected && <CheckIcon className="size-3" />}
                        </span>
                      </span>
                      <span className="text-base font-medium text-balance">
                        <Words text={option.headline} />
                      </span>
                      <span className="line-clamp-4 text-sm whitespace-pre-line text-muted-foreground">
                        <Words text={option.caption} />
                      </span>
                      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
                        <span className="text-muted-foreground" lang="">
                          {t("onGraphic")}
                        </span>
                        <span className="font-medium">
                          <Words text={option.imageText.headline} />
                        </span>
                        {option.imageText.subline && (
                          <span className="text-muted-foreground">
                            · <Words text={option.imageText.subline} />
                          </span>
                        )}
                        {option.imageText.badge && <span className="rounded-md border px-1.5 py-0.5">{option.imageText.badge}</span>}
                        <span className="rounded-md bg-foreground px-1.5 py-0.5 text-background">{option.imageText.cta}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            </div>

            <div className="flex shrink-0 flex-col gap-3 border-t bg-muted/30 px-5 py-4 sm:flex-row sm:items-center">
              {canEdit ? (
                <>
                  <label htmlFor={`${id}-skip`} className="flex min-w-0 flex-1 items-start gap-2 text-sm text-muted-foreground">
                    <input id={`${id}-skip`} type="checkbox" name="skip" className="mt-0.5 size-4 shrink-0 accent-primary" data-testid="skip-written" />
                    <span>
                      <span className="text-foreground">{t("skip")}</span>
                      <span className="block text-xs">{t("skipHelp")}</span>
                    </span>
                  </label>
                  <Button type="submit" disabled={choosing} className="shrink-0" data-testid="design-written">
                    {t("design")}
                    <ArrowRightIcon aria-hidden />
                  </Button>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t("reviewerWait")}</p>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
