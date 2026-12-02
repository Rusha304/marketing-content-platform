import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { getUser } from "@/lib/auth/session";

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  // Someone already signed in has no business on these pages.
  if (await getUser()) redirect("/");
  const t = await getTranslations("common");
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-between px-6 py-4">
        <span className="font-semibold">{t("appName")}</span>
        <LanguageSwitcher />
      </header>
      <main id="main" className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 pb-24">
        {children}
      </main>
    </div>
  );
}
