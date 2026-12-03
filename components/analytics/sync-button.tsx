"use client";

import { RefreshCwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { requestSync, type SyncResult } from "@/lib/analytics/actions";
import { reach } from "@/lib/reach";

/** "Sync now": queues every connected account; the board refreshes as numbers arrive. */
export function SyncButton({ workspace }: { workspace: string }) {
  const t = useTranslations("analytics.sync");
  const network = useTranslations("library.fileErrors");
  const [state, action, pending] = useActionState(async (previous: SyncResult) => {
    const result = await reach(() => requestSync(workspace));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    return result;
  }, {});
  const router = useRouter();
  useEffect(() => {
    if (state.error) toast.error(t(`errors.${state.error}`));
    if (!state.ok) return;
    toast.success(t("queued"));
    // New numbers arrive over the next minute or so: the board follows along, then stops.
    let left = 12;
    const timer = setInterval(() => {
      router.refresh();
      if (--left === 0) clearInterval(timer);
    }, 5000);
    return () => clearInterval(timer);
  }, [state, t, router]);
  return (
    <Button type="button" variant="outline" className="gap-1.5" disabled={pending} onClick={() => startTransition(() => action())}>
      <RefreshCwIcon aria-hidden />
      {pending ? t("busy") : t("button")}
    </Button>
  );
}
