import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button, buttonVariants } from "@/components/ui/button";
import { availableProviders, type SsoProvider } from "@/lib/auth/providers";
import { signInWithProvider } from "@/lib/auth/sso";

/** Google and Microsoft marks, drawn simply, in their own colours. */
function ProviderMark({ provider }: { provider: SsoProvider }) {
  if (provider === "google") {
    return (
      <svg aria-hidden viewBox="0 0 24 24" className="size-4">
        <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7Z" />
        <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
        <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
        <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
      </svg>
    );
  }
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4">
      <path fill="#F25022" d="M1 1h10.5v10.5H1z" />
      <path fill="#7FBA00" d="M12.5 1H23v10.5H12.5z" />
      <path fill="#00A4EF" d="M1 12.5h10.5V23H1z" />
      <path fill="#FFB900" d="M12.5 12.5H23V23H12.5z" />
    </svg>
  );
}

/** "Continue with Google / Microsoft", real or demo, for whatever this deployment offers. */
export async function ProviderButtons({ next }: { next: string }) {
  const { real, demo } = availableProviders();
  if (real.length === 0 && !demo) return null;
  const t = await getTranslations();
  const shown: SsoProvider[] = demo ? ["google", "azure"] : real;

  return (
    <div className="flex flex-col gap-2" data-testid="provider-buttons">
      {shown.map((provider) =>
        demo && !real.includes(provider) ? (
          <Link
            key={provider}
            href={`/auth/demo?provider=${provider}&next=${encodeURIComponent(next)}`}
            className={buttonVariants({ variant: "outline", className: "w-full gap-2" })}
          >
            <ProviderMark provider={provider} />
            {t("auth.sso.continueWithDemo", { provider: t(`providers.${provider}`) })}
          </Link>
        ) : (
          <form key={provider} action={signInWithProvider}>
            <input type="hidden" name="provider" value={provider} />
            <input type="hidden" name="next" value={next} />
            <Button type="submit" variant="outline" className="w-full gap-2">
              <ProviderMark provider={provider} />
              {t("auth.sso.continueWith", { provider: t(`providers.${provider}`) })}
            </Button>
          </form>
        ),
      )}
      {demo && <p className="text-xs text-muted-foreground">{t("auth.sso.demoNote")}</p>}
    </div>
  );
}
