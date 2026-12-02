"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { disconnectAccount } from "@/lib/accounts/actions";
import { reach } from "@/lib/reach";

/**
 * Disconnects an account after asking, since anything queued for it is
 * cancelled. Cancel (or Escape) puts focus back on Disconnect; once the
 * account is gone, focus moves to its channel's heading (`heading` is its id).
 */
export function DisconnectButton({ workspace, account, name, heading }: { workspace: string; account: string; name: string; heading: string }) {
  const t = useTranslations("accounts");
  const common = useTranslations("common");
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [pending, startTransition] = useTransition();
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);

  useEffect(() => {
    if (asking || !restore.current) return;
    restore.current = false;
    trigger.current?.focus();
  }, [asking]);

  const cancel = () => {
    restore.current = true;
    setAsking(false);
  };

  if (!asking) {
    return (
      <Button ref={trigger} type="button" variant="ghost" size="xs" onClick={() => setAsking(true)}>
        {t("disconnect")}
      </Button>
    );
  }
  return (
    <span
      role="group"
      aria-labelledby={`${id}-ask`}
      className="flex flex-wrap items-center gap-2"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) {
          event.stopPropagation();
          cancel();
        }
      }}
    >
      <span id={`${id}-ask`} className="text-xs">
        {t("disconnectConfirm", { name })}
      </span>
      <Button
        type="button"
        variant="destructive"
        size="xs"
        disabled={pending}
        autoFocus
        onClick={() =>
          startTransition(async () => {
            const result = await reach(() => disconnectAccount({ workspace, account }));
            if (result?.ok) {
              toast.success(t("disconnected"));
              // This control goes away with the account; the channel's heading keeps the place.
              document.getElementById(heading)?.focus();
              return;
            }
            toast.error(result?.error === "busy" ? t("errors.busy") : common("unexpectedError"));
            cancel();
          })
        }
      >
        {t("disconnect")}
      </Button>
      <Button type="button" variant="ghost" size="xs" onClick={cancel} disabled={pending}>
        {common("cancel")}
      </Button>
    </span>
  );
}
