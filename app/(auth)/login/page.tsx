import { getTranslations } from "next-intl/server";
import { MagicLinkForm, PasswordForm, SwitchLink } from "@/components/auth/auth-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { sendMagicLink, signIn } from "@/lib/auth/actions";
import { safeNextPath } from "@/lib/validation";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const linkFailed = params.error === "linkInvalid";
  const failed = params.error === "unexpected";
  const t = await getTranslations();
  const signupHref = next === "/" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`;

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{t("auth.signInTitle")}</h1>
      {(linkFailed || failed) && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            {linkFailed ? t("auth.errors.linkInvalid") : t("common.unexpectedError")}
          </AlertDescription>
        </Alert>
      )}
      <PasswordForm mode="signIn" action={signIn} next={next} />
      <Separator />
      <MagicLinkForm action={sendMagicLink} next={next} />
      <SwitchLink href={signupHref} prompt={t("auth.noAccount")} label={t("auth.signUp")} />
    </>
  );
}
