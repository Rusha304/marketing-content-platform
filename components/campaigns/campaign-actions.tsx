"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  rejectConfirmedFact,
  retryCampaign,
  writeCampaignAgain,
  type CampaignFormState,
  type PostActionState,
  type WriteAgainState,
} from "@/lib/campaigns/actions";
import { reach } from "@/lib/reach";

/**
 * Starts a stuck campaign again. After a failure every post is written again
 * from the start, so that asks first; a campaign waiting for AI quota only
 * resumes where it stopped.
 */
export function RetryCampaign({ workspace, campaign, restart }: { workspace: string; campaign: string; restart: boolean }) {
  const t = useTranslations("campaigns");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const [confirming, setConfirming] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const [, action, pending] = useActionState(async (previous: CampaignFormState, formData: FormData) => {
    const result = await reach(() => retryCampaign(previous, formData));
    if (!result) toast.error(network("network"));
    else if (result.error) toast.error(result.error === "rateLimited" ? t("form.errors.rateLimited") : common("unexpectedError"));
    setConfirming(false);
    return result ?? previous;
  }, {});

  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form);
    startTransition(() => action(data));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (restart && !confirming) {
          setConfirming(true);
          return;
        }
        submit(event.currentTarget);
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="campaign" value={campaign} />
      {confirming ? (
        <>
          <span role="alert" className="text-sm">
            {t("page.retryConfirm")}
          </span>
          <Button type="submit" size="sm" disabled={pending} autoFocus>
            {t("page.retry")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setConfirming(false);
              requestAnimationFrame(() => retryButton.current?.focus());
            }}
          >
            {common("cancel")}
          </Button>
        </>
      ) : (
        <Button ref={retryButton} type="submit" variant="outline" size="sm" disabled={pending}>
          {t("page.retry")}
        </Button>
      )}
    </form>
  );
}

export function StopUsingFact({ workspace, campaign, fact }: { workspace: string; campaign: string; fact: string }) {
  const common = useTranslations("common");
  const t = useTranslations("campaigns.page");
  const network = useTranslations("library.fileErrors");
  const form = useRef<HTMLFormElement>(null);
  const [, action, pending] = useActionState(async (previous: PostActionState, formData: FormData) => {
    const result = await reach(() => rejectConfirmedFact(previous, formData));
    if (!result) toast.error(network("network"));
    else if (result.error) toast.error(common("unexpectedError"));
    else {
      // The button goes away with the fact; keep focus on its list.
      const list = form.current?.closest("ul");
      if (list instanceof HTMLElement) {
        list.tabIndex = -1;
        requestAnimationFrame(() => list.focus());
      }
    }
    return result ?? previous;
  }, {});
  return (
    <form
      ref={form}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="campaign" value={campaign} />
      <input type="hidden" name="fact" value={fact} />
      <Button type="submit" variant="ghost" size="xs" disabled={pending}>
        {t("stopUsing")}
      </Button>
    </form>
  );
}

/**
 * Writes every post of a ready campaign again from the facts as they are now,
 * after a person confirmed what was waiting. Every post is replaced, so it
 * asks first.
 */
export function WriteAgain({ workspace, campaign, emphasis }: { workspace: string; campaign: string; emphasis: boolean }) {
  const t = useTranslations("campaigns");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const [confirming, setConfirming] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const [, action, pending] = useActionState(async (previous: WriteAgainState, formData: FormData) => {
    const result = await reach(() => writeCampaignAgain(previous, formData));
    if (!result) toast.error(network("network"));
    else if (result.error === "locked" || result.error === "published" || result.error === "busy") toast.error(t(`page.writeAgainErrors.${result.error}`));
    else if (result.error) toast.error(result.error === "rateLimited" ? t("form.errors.rateLimited") : common("unexpectedError"));
    setConfirming(false);
    return result ?? previous;
  }, {});

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!confirming) {
          setConfirming(true);
          return;
        }
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
      className="flex flex-wrap items-center gap-2"
      data-testid="write-again"
    >
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="campaign" value={campaign} />
      {confirming ? (
        <>
          <span role="alert" className="text-sm">
            {t("page.writeAgainConfirm")}
          </span>
          <Button type="submit" size="sm" disabled={pending} autoFocus>
            {t("page.writeAgain")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setConfirming(false);
              requestAnimationFrame(() => opener.current?.focus());
            }}
          >
            {common("cancel")}
          </Button>
        </>
      ) : (
        <>
          {emphasis && <span className="text-sm text-muted-foreground">{t("page.writeAgainHelp")}</span>}
          <Button ref={opener} type="submit" variant={emphasis ? "default" : "outline"} size="sm" disabled={pending}>
            {t("page.writeAgain")}
          </Button>
        </>
      )}
    </form>
  );
}
