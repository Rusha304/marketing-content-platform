"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { connectBlueskyAccount } from "@/lib/accounts/actions";
import { reach } from "@/lib/reach";

/** Connects Bluesky with a handle and an app password. */
export function BlueskyForm({ workspace }: { workspace: string }) {
  const t = useTranslations("accounts");
  const common = useTranslations("common");
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        startTransition(async () => {
          setError(null);
          const result = await reach(() =>
            connectBlueskyAccount({ workspace, identifier: data.get("identifier"), appPassword: data.get("appPassword") }),
          );
          if (result?.ok) {
            toast.success(t("connected", { provider: "Bluesky" }));
            form.reset();
          } else if (result?.error === "invalid" && (result.field === "identifier" || result.field === "appPassword")) {
            const field = t(result.field === "identifier" ? "bluesky.handle" : "bluesky.appPassword");
            setError(
              result.problem === "required"
                ? t("errors.required", { field })
                : result.problem === "tooLong"
                  ? t("errors.tooLong", { field, count: result.length ?? 0, max: result.max ?? 0 })
                  : t("errors.fieldInvalid", { field }),
            );
          } else setError(result?.error && result.error !== "unexpected" ? t(`errors.${result.error}`) : common("unexpectedError"));
        });
      }}
      className="flex flex-col gap-3"
      data-testid="bluesky-form"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-identifier`}>{t("bluesky.handle")}</Label>
          <Input id={`${id}-identifier`} name="identifier" placeholder="name.bsky.social" autoComplete="username" required maxLength={253} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-password`}>{t("bluesky.appPassword")}</Label>
          <Input
            id={`${id}-password`}
            name="appPassword"
            type="password"
            autoComplete="off"
            required
            maxLength={100}
            aria-describedby={`${id}-help`}
          />
        </div>
      </div>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t("bluesky.help")}
      </p>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" className="self-start" disabled={pending}>
        {t("connect", { provider: "Bluesky" })}
      </Button>
    </form>
  );
}
