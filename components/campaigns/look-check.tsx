"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useId, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LOOK_CHOICES, lookSettledKey, type LookChoice } from "@/lib/campaigns/look";
import { adjustCampaignLook, type LookActionState } from "@/lib/campaigns/look-actions";
import { reach } from "@/lib/reach";

/** Fired in this tab when a campaign's look is settled (the storage event only reaches other tabs). */
const SETTLED_EVENT = "aurelle:look-settled";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(SETTLED_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(SETTLED_EVENT, onChange);
  };
}

function storedSettled(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    // Storage can be switched off (private windows, some policies): the card is simply asked again.
    return false;
  }
}

/**
 * Asked once per campaign when its posts are ready: whether the look is
 * right, with a few one-tap changes that apply to every channel and language
 * together. "Looks great" puts it away for this campaign in this browser.
 */
export function LookCheck({ workspace, campaign }: { workspace: string; campaign: string }) {
  const t = useTranslations("campaigns.look");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const id = useId();
  const card = useRef<HTMLElement>(null);
  const key = lookSettledKey(campaign);
  // Hidden on the server and until the browser has said, so a settled campaign never flashes the card.
  const stored = useSyncExternalStore(subscribe, () => storedSettled(key), () => true);
  const [settled, setSettled] = useState(false);
  // Once a change is on its way the buttons stay off: the posts are being designed again.
  const [sent, setSent] = useState(false);
  const [, action, pending] = useActionState(async (previous: LookActionState, formData: FormData) => {
    const result = await reach(() => adjustCampaignLook(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    if (result.ok) {
      setSent(true);
      toast.success(t("updating"));
    } else if (result.error === "notAllowed" || result.error === "invalidChoice" || result.error === "busy" || result.error === "rateLimited") {
      toast.error(t(`errors.${result.error}`));
    } else {
      toast.error(common("unexpectedError"));
    }
    return result;
  }, {});

  if (stored || settled) return null;

  const choose = (choice: LookChoice) => {
    const data = new FormData();
    data.set("workspace", workspace);
    data.set("campaign", campaign);
    data.set("choice", choice);
    startTransition(() => action(data));
  };

  const settle = () => {
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Not remembered past this page, but put away all the same.
    }
    // The button goes away with the card: focus moves on to what follows it.
    const next = card.current?.nextElementSibling;
    if (next instanceof HTMLElement) {
      if (next.tabIndex < 0) next.tabIndex = -1;
      requestAnimationFrame(() => next.focus());
    }
    setSettled(true);
    window.dispatchEvent(new Event(SETTLED_EVENT));
  };

  return (
    <section ref={card} aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-lg border p-4" data-testid="look-check">
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-title`} className="text-sm font-medium">
          {t("title")}
        </h2>
        <p className="text-xs text-muted-foreground">{sent ? t("updating") : t("help")}</p>
      </div>
      <div className="flex flex-wrap gap-2" aria-busy={pending || undefined}>
        <Button type="button" size="sm" onClick={settle} disabled={pending} data-testid="look-great">
          {t("looksGreat")}
        </Button>
        {LOOK_CHOICES.map((choice) => (
          <Button
            key={choice}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => choose(choice)}
            disabled={pending || sent}
            data-testid="look-choice"
            data-choice={choice}
          >
            {t(`choices.${choice}`)}
          </Button>
        ))}
      </div>
    </section>
  );
}
