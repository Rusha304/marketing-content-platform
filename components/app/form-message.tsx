"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { ActionState } from "@/lib/workspaces/actions";

/** Shows the outcome of a workspace action in the reader's language. */
export function FormMessage({
  state,
  success,
  invalid,
}: {
  state: ActionState;
  success?: string;
  /** What to say when the input did not validate. */
  invalid?: string;
}) {
  const t = useTranslations();
  if (state.error) {
    const text =
      state.error === "lastOwner"
        ? t("members.errors.lastOwner")
        : state.error === "alreadyMember"
          ? t("members.errors.alreadyMember")
          : state.error === "notAllowed"
            ? t("members.errors.notAllowed")
            : state.error === "invalidInvitation"
              ? t("invite.invalid")
              : state.error === "invalid"
                ? (invalid ?? t("common.unexpectedError"))
                : t("common.unexpectedError");
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{text}</AlertDescription>
      </Alert>
    );
  }
  if (state.ok && success) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {success}
      </p>
    );
  }
  return null;
}
