"use client";

import { RefreshCwIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { dismissRecommendation, refreshRecommendations } from "@/lib/analytics/strategy-actions";
import { reach } from "@/lib/reach";

/** Works the recommendations out again now; the page follows for a minute. */
export function RefreshRecommendations({ workspace }: { workspace: string }) {
  const t = useTranslations("strategies.recommendations");
  const network = useTranslations("library.fileErrors");
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      className="gap-1.5"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await reach(() => refreshRecommendations(workspace));
          if (!result) return void toast.error(network("network"));
          if (result.error) return void toast.error(t(`errors.${result.error === "rateLimited" ? "rateLimited" : result.error === "notAllowed" ? "notAllowed" : "unexpected"}`));
          toast.success(t("queued"));
          let left = 12;
          const timer = setInterval(() => {
            router.refresh();
            if (--left === 0) clearInterval(timer);
          }, 5000);
        })
      }
    >
      <RefreshCwIcon aria-hidden />
      {pending ? t("refreshing") : t("refresh")}
    </Button>
  );
}

export function DismissRecommendation({ workspace, recommendation }: { workspace: string; recommendation: string }) {
  const t = useTranslations("strategies.recommendations");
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
          const result = await reach(() => dismissRecommendation(workspace, recommendation));
          if (!result) return void toast.error(network("network"));
          if (result.error) return void toast.error(t(`errors.${result.error === "notAllowed" ? "notAllowed" : "unexpected"}`));
          toast.success(t("dismissed"));
        })
      }
    >
      {t("dismiss")}
    </Button>
  );
}
