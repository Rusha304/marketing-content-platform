"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { reach } from "@/lib/reach";
import { checkSignInsNow, previewSignInPolicy, saveSignInPolicy, type Refusal } from "@/lib/security/policy";

const REAUTH_CHOICES = [0, 8, 12, 24, 72, 168] as const;

export interface PolicyValue {
  ssoRequired: boolean;
  providers: ("google" | "azure")[];
  domains: string[];
  tenants: string[];
  reauthHours: number | null;
}

const list = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

/**
 * The workspace's sign-in policy, with a live preview of who it would shut
 * out. Saving a policy your own session fails is refused by the database.
 */
export function SignInPolicy({ workspace, policy }: { workspace: string; policy: PolicyValue }) {
  const t = useTranslations("security.policy");
  const providerName = useTranslations("providers");
  const common = useTranslations("common");
  const id = useId();
  const [ssoRequired, setSsoRequired] = useState(policy.ssoRequired);
  const [providers, setProviders] = useState(policy.providers);
  const [domains, setDomains] = useState(policy.domains.join(", "));
  const [tenants, setTenants] = useState(policy.tenants.join(", "));
  const [reauth, setReauth] = useState(policy.reauthHours ?? 0);
  const [preview, setPreview] = useState<{ email: string; reason: Refusal }[] | "invalid" | null>(null);
  const [pending, start] = useTransition();
  const [checking, startCheck] = useTransition();

  const input = { workspace, ssoRequired, providers, domains: list(domains), tenants: list(tenants), reauthHours: reauth || null };
  const key = JSON.stringify(input);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void reach(() => previewSignInPolicy(JSON.parse(key))).then((result) => {
        if (!live) return;
        setPreview(result && !("error" in result) ? result : "invalid");
      });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);

  const reason = (code: Refusal) => t(`reasons.${code}`);
  const toggle = (provider: "google" | "azure") =>
    setProviders((current) => (current.includes(provider) ? current.filter((item) => item !== provider) : [...current, provider]));

  return (
    <div className="flex flex-col gap-5 rounded-xl border bg-card p-5" data-testid="sign-in-policy">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-sso`} className="font-medium">
            {t("require")}
          </Label>
          <p className="text-sm text-muted-foreground">{t("requireHelp")}</p>
        </div>
        <Switch id={`${id}-sso`} checked={ssoRequired} onCheckedChange={setSsoRequired} />
      </div>

      <fieldset className="flex flex-col gap-2" disabled={!ssoRequired}>
        <legend className="mb-1 text-sm font-medium">{t("providers")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {(["google", "azure"] as const).map((provider) => (
            <label key={provider} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-primary" checked={providers.includes(provider)} onChange={() => toggle(provider)} />
              {providerName(provider)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-domains`}>{t("domains")}</Label>
          <Input id={`${id}-domains`} value={domains} onChange={(event) => setDomains(event.target.value)} placeholder="csulb.edu" disabled={!ssoRequired} aria-describedby={`${id}-domains-help`} />
          <p id={`${id}-domains-help`} className="text-xs text-muted-foreground">
            {t("domainsHelp")}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-tenants`}>{t("tenants")}</Label>
          <Input
            id={`${id}-tenants`}
            value={tenants}
            onChange={(event) => setTenants(event.target.value)}
            placeholder="00000000-0000-0000-0000-000000000000"
            disabled={!ssoRequired || !providers.includes("azure")}
            aria-describedby={`${id}-tenants-help`}
          />
          <p id={`${id}-tenants-help`} className="text-xs text-muted-foreground">
            {t("tenantsHelp")}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 sm:max-w-xs">
        <Label htmlFor={`${id}-reauth`}>{t("reauth")}</Label>
        <NativeSelect id={`${id}-reauth`} value={String(reauth)} onChange={(event) => setReauth(Number(event.target.value))}>
          {REAUTH_CHOICES.map((hours) => (
            <option key={hours} value={hours}>
              {hours === 0 ? t("reauthNever") : t("reauthHours", { hours })}
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm" role="status" aria-live="polite" data-testid="policy-preview">
        {preview === null ? (
          <span className="text-muted-foreground">{t("previewLoading")}</span>
        ) : preview === "invalid" ? (
          <span className="text-destructive">{t("invalid")}</span>
        ) : preview.length === 0 ? (
          <span className="text-muted-foreground">{t("previewNone")}</span>
        ) : (
          <div className="flex flex-col gap-1">
            <span>{t("previewSome", { count: preview.length })}</span>
            <ul className="flex flex-col gap-0.5 text-muted-foreground">
              {preview.slice(0, 8).map((row) => (
                <li key={row.email}>
                  {row.email} · {reason(row.reason)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={pending || preview === "invalid"}
          onClick={() =>
            start(async () => {
              const result = await reach(() => saveSignInPolicy(input));
              if (result?.ok) toast.success(t("saved"));
              else if (result && result.error === "locksYouOut") toast.error(t("locksYouOut", { reason: reason(result.reason) }));
              else if (result && result.error === "notAllowed") toast.error(t("notAllowed"));
              else if (result && result.error === "invalid") toast.error(t("invalid"));
              else toast.error(common("unexpectedError"));
            })
          }
        >
          {t("save")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={checking}
          onClick={() =>
            startCheck(async () => {
              const result = await reach(() => checkSignInsNow({ workspace }));
              if (result?.ok) toast.success(t("checking", { count: result.queued }));
              else if (result?.error === "rateLimited") toast.error(t("checkLimited"));
              else toast.error(common("unexpectedError"));
            })
          }
        >
          {t("checkNow")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("checkHelp")}</p>
      </div>
    </div>
  );
}
