"use client";

import { ArrowRightIcon, BookOpenCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { designWrittenPosts, type DesignWrittenState } from "@/lib/campaigns/actions";
import { reach } from "@/lib/reach";

export interface WrittenTab {
  id: string;
  /** "Instagram · English". */
  label: string;
  /** The post, in its written mode. */
  content: React.ReactNode;
}

/**
 * "Your posts are written": a dialog over the progress panel, so the steps
 * (writing, your check, designing...) stay in view. It opens by itself once
 * every post is written and checked, shows one post at a time, lets a person
 * change any of them, and sends them on with "Continue to design". Closed, it
 * leaves a button in the progress panel to open it again.
 */
export function WrittenReview({
  workspace,
  campaign,
  canEdit,
  stillChecking,
  details,
  tabs,
}: {
  workspace: string;
  campaign: string;
  canEdit: boolean;
  /** Posts whose words are still being checked or rewritten. */
  stillChecking: number;
  /** Details the files do not give, asked for once (MissingDetails), or null. */
  details: React.ReactNode;
  tabs: WrittenTab[];
}) {
  const t = useTranslations("campaigns.written");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const id = useId();
  const ready = stillChecking === 0;
  const [open, setOpen] = useState(ready);
  // It opens by itself once, the moment the posts are ready; after that only when asked.
  const opened = useRef(ready);
  useEffect(() => {
    if (ready && !opened.current) {
      opened.current = true;
      setOpen(true);
    }
  }, [ready]);

  const [, design, designing] = useActionState(async (previous: DesignWrittenState, formData: FormData) => {
    const result = await reach(() => designWrittenPosts(previous, formData));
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
      <Button type="button" variant={ready ? "default" : "outline"} size="sm" disabled={!ready} onClick={() => setOpen(true)} data-testid="open-written">
        <BookOpenCheckIcon aria-hidden />
        {ready ? t("reopen") : t("stillChecking", { count: stillChecking })}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[min(88vh,52rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" data-testid="written-review">
          <DialogHeader className="gap-1 px-5 pt-5 pb-3">
            <DialogTitle className="text-lg font-medium">{t("title")}</DialogTitle>
            <DialogDescription>{t("help")}</DialogDescription>
          </DialogHeader>

          <Tabs defaultValue={tabs[0]?.id} className="min-h-0 flex-1 gap-0">
            <div className="border-b px-5">
              <TabsList variant="line" className="h-9 w-full justify-start overflow-x-auto [scrollbar-width:none]">
                {tabs.map((tab) => (
                  <TabsTrigger key={tab.id} value={tab.id} className="flex-none px-2" data-testid="written-tab">
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
              {details && <div className="mb-4">{details}</div>}
              {tabs.map((tab) => (
                <TabsContent key={tab.id} value={tab.id} className="animate-in fade-in-0 duration-150 ease-(--ease-out) motion-reduce:animate-none">
                  {tab.content}
                </TabsContent>
              ))}
            </div>
          </Tabs>

          <div className="flex flex-col gap-3 border-t bg-muted/30 px-5 py-4 sm:flex-row sm:items-center">
            {canEdit ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  startTransition(() => design(data));
                }}
                className="flex w-full flex-col gap-3 sm:flex-row sm:items-center"
              >
                <input type="hidden" name="workspace" value={workspace} />
                <input type="hidden" name="campaign" value={campaign} />
                <label htmlFor={`${id}-skip`} className="flex min-w-0 flex-1 items-start gap-2 text-sm text-muted-foreground">
                  <input id={`${id}-skip`} type="checkbox" name="skip" className="mt-0.5 size-4 shrink-0 accent-primary" data-testid="skip-written" />
                  <span>
                    <span className="text-foreground">{t("skip")}</span>
                    <span className="block text-xs">{t("skipHelp")}</span>
                  </span>
                </label>
                <Button type="submit" disabled={designing || !ready} className="shrink-0" data-testid="design-written">
                  {t("design")}
                  <ArrowRightIcon aria-hidden />
                </Button>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">{t("reviewerWait")}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
