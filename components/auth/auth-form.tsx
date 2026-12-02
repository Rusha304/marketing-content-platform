"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AuthFormState } from "@/lib/auth/actions";
import { PASSWORD_MIN_LENGTH } from "@/lib/validation";

type Action = (state: AuthFormState, formData: FormData) => Promise<AuthFormState>;

function Message({ state }: { state: AuthFormState }) {
  const t = useTranslations("auth");
  const common = useTranslations("common");
  if (state.sent) {
    return (
      <Alert role="status">
        <AlertDescription>
          {state.sent === "magicLink"
            ? t("magicLinkSent", { email: state.email ?? "" })
            : t("confirmSent")}
        </AlertDescription>
      </Alert>
    );
  }
  if (state.error) {
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>
          {state.error === "unexpected"
            ? common("unexpectedError")
            : t(`errors.${state.error}`, { min: PASSWORD_MIN_LENGTH })}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

export function PasswordForm({
  mode,
  action,
  next,
}: {
  mode: "signIn" | "signUp";
  action: Action;
  next: string;
}) {
  const t = useTranslations("auth");
  const common = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  const id = useId();

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="next" value={next} />
      <Message state={state} />
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-email`}>{common("email")}</Label>
        <Input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-password`}>{common("password")}</Label>
        <Input
          id={`${id}-password`}
          name="password"
          type="password"
          autoComplete={mode === "signUp" ? "new-password" : "current-password"}
          minLength={mode === "signUp" ? PASSWORD_MIN_LENGTH : undefined}
          aria-describedby={mode === "signUp" ? `${id}-hint` : undefined}
          required
        />
        {mode === "signUp" && (
          <p id={`${id}-hint`} className="text-sm text-muted-foreground">
            {t("passwordHint", { min: PASSWORD_MIN_LENGTH })}
          </p>
        )}
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? common("loading") : t(mode)}
      </Button>
    </form>
  );
}

export function MagicLinkForm({ action, next }: { action: Action; next: string }) {
  const t = useTranslations("auth");
  const common = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  const id = useId();

  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <input type="hidden" name="next" value={next} />
      <Message state={state} />
      <Label htmlFor={`${id}-email`}>{t("orMagicLink")}</Label>
      <div className="flex gap-2">
        <Input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="email"
          placeholder={common("email")}
          defaultValue={state.email}
          required
        />
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? common("loading") : t("sendMagicLink")}
        </Button>
      </div>
    </form>
  );
}

export function SwitchLink({ href, prompt, label }: { href: string; prompt: string; label: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      {prompt}{" "}
      <Link href={href} className="font-medium text-foreground underline underline-offset-4">
        {label}
      </Link>
    </p>
  );
}
