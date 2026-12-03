"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { reach } from "@/lib/reach";
import { acknowledgeEvent, releaseQuarantine } from "@/lib/security/actions";

/** Marks one event as looked at. */
export function AcknowledgeButton({ workspace, event }: { workspace: string; event: string }) {
  const t = useTranslations("security");
  const common = useTranslations("common");
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await reach(() => acknowledgeEvent({ workspace, event }));
          if (!result?.ok) toast.error(common("unexpectedError"));
        })
      }
    >
      {t("events.markReviewed")}
    </Button>
  );
}

/** Lets held-back text through, after the owner has read it. */
export function ReleaseButton({ workspace, source }: { workspace: string; source: string }) {
  const t = useTranslations("security");
  const common = useTranslations("common");
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await reach(() => releaseQuarantine({ workspace, source }));
          if (result?.ok) toast.success(t("quarantine.released", { count: result.released ?? 0 }));
          else toast.error(result?.error === "notAllowed" ? t("ownersOnly") : common("unexpectedError"));
        })
      }
    >
      {t("quarantine.release")}
    </Button>
  );
}
