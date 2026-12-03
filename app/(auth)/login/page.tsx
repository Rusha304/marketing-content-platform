import { getTranslations } from "next-intl/server";
import { MagicLinkForm, PasswordForm, SwitchLink } from "@/components/auth/auth-form";
import { ProviderButtons } from "@/components/auth/provider-buttons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { sendMagicLink, signIn } from "@/lib/auth/actions";
import { safeNextPath } from "@/lib/validation";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const linkFailed = params.error === "linkInvalid";
  const providerFailed = params.error === "signInFailed";
  const failed = params.error === "unexpected";
  const t = await getTranslations();
  const signupHref = next === "/" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`;

  return (
    <>
      <h1 className="text-2xl font-medium tracking-tight">{t("auth.signInTitle")}</h1>
      {(linkFailed || providerFailed || failed) && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            {linkFailed ? t("auth.errors.linkInvalid") : providerFailed ? t("auth.errors.signInFailed") : t("common.unexpectedError")}
          </AlertDescription>
        </Alert>
      )}
      <ProviderButtons next={next} />
      <PasswordForm mode="signIn" action={signIn} next={next} />
      <Separator />
      <MagicLinkForm action={sendMagicLink} next={next} />
      <SwitchLink href={signupHref} prompt={t("auth.noAccount")} label={t("auth.signUp")} />
    </>
  );
}
