import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { authMockEnabled } from "@/lib/auth/mock";
import { demoSignIn, setDemoIdentityDisabled } from "@/lib/auth/sso";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { safeNextPath } from "@/lib/validation";

/**
 * The local demo provider: a stand-in for Google's or Microsoft's account
 * chooser, plus the admin console a university's IT would use to turn an
 * account off. It exists only in mock mode on this machine.
 */
export default async function DemoProviderPage({ searchParams }: PageProps<"/auth/demo">) {
  if (!authMockEnabled(env())) notFound();
  const params = await searchParams;
  const provider = params.provider === "azure" ? "azure" : "google";
  const next = safeNextPath(params.next);
  const t = await getTranslations();
  const name = t(`providers.${provider}`);
  const supabase = await createClient();
  const { data } = await supabase.rpc("demo_identity_list");
  const accounts = (data ?? []).filter((row) => row.provider === provider);

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-between px-6 py-4">
        <span className="font-medium">{t("common.appName")}</span>
        <LanguageSwitcher />
      </header>
      <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 pb-24">
        <div className="flex flex-col gap-2">
          <Badge variant="outline" className="self-start">
            {t("demoIdp.badge")}
          </Badge>
          <h1 className="text-2xl font-medium tracking-tight">{t("demoIdp.title", { provider: name })}</h1>
          <p className="text-muted-foreground text-pretty">{t("demoIdp.description", { provider: name })}</p>
        </div>
        {(params.error === "disabled" || params.error === "unknown") && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{params.error === "disabled" ? t("demoIdp.errorDisabled", { provider: name }) : t("demoIdp.errorUnknown")}</AlertDescription>
          </Alert>
        )}

        {accounts.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{t("demoIdp.empty", { provider: name })}</p>
        ) : (
          <section aria-labelledby="choose" className="flex flex-col gap-2">
            <h2 id="choose" className="text-sm font-medium">
              {t("demoIdp.choose")}
            </h2>
            <ul className="flex flex-col divide-y rounded-xl border bg-card" data-testid="demo-accounts">
              {accounts.map((account) => (
                <li key={account.email}>
                  <form action={demoSignIn}>
                    <input type="hidden" name="email" value={account.email} />
                    <input type="hidden" name="provider" value={provider} />
                    <input type="hidden" name="next" value={next} />
                    <button
                      type="submit"
                      className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-medium text-brand-strong">
                        {account.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">
                          <span className="sr-only">{t("demoIdp.continueAsPrefix")} </span>
                          {account.name}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">{account.email}</span>
                      </span>
                      {account.disabled && <Badge variant="outline">{t("demoIdp.off")}</Badge>}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        )}

        {accounts.length > 0 && (
          <section aria-labelledby="admin" className="flex flex-col gap-2 border-t pt-6" data-testid="demo-admin">
            <h2 id="admin" className="text-sm font-medium">
              {t("demoIdp.adminTitle")}
            </h2>
            <p className="text-xs text-muted-foreground text-pretty">{t("demoIdp.adminHelp")}</p>
            <ul className="flex flex-col gap-1.5">
              {accounts.map((account) => (
                <li key={account.email} className="flex items-center gap-3 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    {t("demoIdp.accountState", { name: account.email, state: account.disabled ? t("demoIdp.off") : t("demoIdp.on") })}
                  </span>
                  <form action={setDemoIdentityDisabled}>
                    <input type="hidden" name="email" value={account.email} />
                    <input type="hidden" name="off" value={account.disabled ? "false" : "true"} />
                    <input type="hidden" name="provider" value={provider} />
                    <input type="hidden" name="next" value={next} />
                    <Button type="submit" variant="outline" size="xs" aria-label={`${account.disabled ? t("demoIdp.turnOn") : t("demoIdp.turnOff")} ${account.email}`}>
                      {account.disabled ? t("demoIdp.turnOn") : t("demoIdp.turnOff")}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          {t("demoIdp.back")}
        </Link>
      </main>
    </div>
  );
}
