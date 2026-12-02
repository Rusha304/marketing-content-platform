"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";
import { FormMessage } from "@/components/app/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { acceptInvitation, createWorkspace } from "@/lib/workspaces/actions";

export function CreateWorkspaceForm() {
  const t = useTranslations();
  const [state, action, pending] = useActionState(createWorkspace, {});
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormMessage state={state} invalid={t("settings.errors.nameRequired")} />
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-name`}>{t("settings.name")}</Label>
        <Input id={`${id}-name`} name="name" maxLength={120} required />
      </div>
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? t("common.loading") : t("workspace.create")}
      </Button>
    </form>
  );
}

export function AcceptInviteForm({ token }: { token: string }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(acceptInvitation, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <FormMessage state={state} />
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? t("common.loading") : t("invite.accept")}
      </Button>
    </form>
  );
}
