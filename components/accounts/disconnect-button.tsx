"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { disconnectAccount } from "@/lib/accounts/actions";
import { reach } from "@/lib/reach";

/** Disconnects an account after asking, since anything queued for it is cancelled. */
export function DisconnectButton({ workspace, account, name }: { workspace: string; account: string; name: string }) {
  const t = useTranslations("accounts");
  const common = useTranslations("common");
  const [asking, setAsking] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!asking) {
    return (
      <Button type="button" variant="ghost" size="xs" onClick={() => setAsking(true)}>
        {t("disconnect")}
      </Button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label={t("disconnectConfirm", { name })}>
      <span className="text-xs">{t("disconnectConfirm", { name })}</span>
      <Button
        type="button"
        variant="destructive"
        size="xs"
        disabled={pending}
        autoFocus
        onClick={() =>
          startTransition(async () => {
            const result = await reach(() => disconnectAccount({ workspace, account }));
            if (result?.ok) toast.success(t("disconnected"));
            else toast.error(common("unexpectedError"));
            setAsking(false);
          })
        }
      >
        {t("disconnect")}
      </Button>
      <Button type="button" variant="ghost" size="xs" onClick={() => setAsking(false)}>
        {common("cancel")}
      </Button>
    </span>
  );
}
