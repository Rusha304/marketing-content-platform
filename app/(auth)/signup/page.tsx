import { getTranslations } from "next-intl/server";
import { PasswordForm, SwitchLink } from "@/components/auth/auth-form";
import { signUp } from "@/lib/auth/actions";
import { safeNextPath } from "@/lib/validation";

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const next = safeNextPath((await searchParams).next);
  const t = await getTranslations("auth");
  const loginHref = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{t("signUpTitle")}</h1>
      <PasswordForm mode="signUp" action={signUp} next={next} />
      <SwitchLink href={loginHref} prompt={t("haveAccount")} label={t("signIn")} />
    </>
  );
}
