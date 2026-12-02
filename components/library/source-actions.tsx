"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deleteSource, retrySource } from "@/lib/library/actions";

export function RetryButton({ workspace, source }: { workspace: string; source: string }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(retrySource, {});
  useEffect(() => {
    if (state.error) toast.error(t("common.unexpectedError"));
  }, [state, t]);
  return (
    <form action={action}>
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="source" value={source} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {t("library.retry")}
      </Button>
    </form>
  );
}

export function DeleteButton({ workspace, source, name }: { workspace: string; source: string; name: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [state, action, pending] = useActionState(deleteSource, {});
  useEffect(() => {
    if (state.ok) {
      toast.success(t("library.deleted"));
      router.push(`/${workspace}/library`);
    } else if (state.error) {
      toast.error(
        state.error === "brandLogo"
          ? t("library.logoOwnerOnly")
          : state.error === "notAllowed"
            ? t("library.readOnly")
            : t("common.unexpectedError"),
      );
    }
  }, [state, t, router, workspace]);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(t("library.deleteConfirm", { name }))) event.preventDefault();
      }}
    >
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="source" value={source} />
      <Button type="submit" variant="destructive" size="sm" disabled={pending}>
        {t("library.delete")}
      </Button>
    </form>
  );
}
