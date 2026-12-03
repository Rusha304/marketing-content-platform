"use client";

import { RefreshCwIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { requestSync } from "@/lib/analytics/actions";
import { reach } from "@/lib/reach";

/** How long, and how often, the board refreshes itself after a sync starts. */
const FOLLOW_MS = 60_000;
const EVERY_MS = 5_000;

/** "Sync now": queues every connected account; the board then refreshes for a minute as numbers arrive. */
export function SyncButton({ workspace }: { workspace: string }) {
  const t = useTranslations("analytics.sync");
  const network = useTranslations("library.fileErrors");
  const router = useRouter();
  const [pending, start] = useTransition();
  // Set once per sync started; the refreshes stop by themselves.
  const [started, setStarted] = useState<number | null>(null);
  useEffect(() => {
    if (started === null) return;
    const timer = setInterval(() => router.refresh(), EVERY_MS);
    const stop = setTimeout(() => clearInterval(timer), FOLLOW_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [started, router]);

  return (
    <Button
      type="button"
      variant="outline"
      className="gap-1.5"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await reach(() => requestSync(workspace));
          if (!result) return void toast.error(network("network"));
          if (result.error) return void toast.error(t(`errors.${result.error}`));
          toast.success(t("queued"));
          setStarted(Date.now());
        })
      }
    >
      <RefreshCwIcon aria-hidden />
      {pending ? t("busy") : t("button")}
    </Button>
  );
}
