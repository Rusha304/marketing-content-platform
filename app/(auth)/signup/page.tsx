import { getTranslations } from "next-intl/server";
import { PasswordForm, SwitchLink } from "@/components/auth/auth-form";
import { ProviderButtons } from "@/components/auth/provider-buttons";
import { signUp } from "@/lib/auth/actions";
import { safeNextPath } from "@/lib/validation";

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const next = safeNextPath((await searchParams).next);
  const t = await getTranslations("auth");
  const loginHref = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;

  return (
    <>
      <h1 className="text-2xl font-medium tracking-tight">{t("signUpTitle")}</h1>
      {/* A first Google or Microsoft sign-in creates the account, so the same buttons belong here. */}
      <ProviderButtons next={next} />
      <PasswordForm mode="signUp" action={signUp} next={next} />
      <SwitchLink href={loginHref} prompt={t("haveAccount")} label={t("signIn")} />
    </>
  );
}
