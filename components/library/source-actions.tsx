"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deleteSource, dismissOfferHint, relabelSource, retrySource } from "@/lib/library/actions";

/** A Library file that looks like a one-time offer: it probably belongs to one campaign. */
export function OfferHint({ workspace, source, canEdit }: { workspace: string; source: string; canEdit: boolean }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(dismissOfferHint, {});
  useEffect(() => {
    if (state.error) toast.error(t("common.unexpectedError"));
  }, [state, t]);
  return (
    <form action={action} className="mt-1 flex flex-col items-start gap-1 text-xs text-muted-foreground" data-testid="offer-hint">
      <span>{t("library.offerHint.text")}</span>
      {canEdit && (
        <>
          <input type="hidden" name="workspace" value={workspace} />
          <input type="hidden" name="source" value={source} />
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            {t("library.offerHint.keep")}
          </Button>
        </>
      )}
    </form>
  );
}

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

/** The AI's suggested label for an upload, with a way to apply it. */
export function SuggestedRole({ workspace, source, role, canEdit }: { workspace: string; source: string; role: "fact_source" | "style_reference" | "asset_only"; canEdit: boolean }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(relabelSource, {});
  useEffect(() => {
    if (state.ok) toast.success(t("library.relabeled"));
    else if (state.error) toast.error(t("common.unexpectedError"));
  }, [state, t]);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm" data-testid="suggested-role">
      <span>{t("library.suggestedRole", { role: t(`library.roles.${role}`) })}</span>
      {canEdit && (
        <>
          <input type="hidden" name="workspace" value={workspace} />
          <input type="hidden" name="source" value={source} />
          <input type="hidden" name="role" value={role} />
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            {t("library.applySuggestedRole")}
          </Button>
        </>
      )}
    </form>
  );
}
