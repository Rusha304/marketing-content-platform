import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";
import { getUser } from "@/lib/auth/session";
import { KeepInvite } from "@/components/auth/keep-invite";

/** Pages for a signed-in person outside any workspace. */
export default async function AccountLayout({ children }: LayoutProps<"/">) {
  // Each page decides where sign-in should bring the person back to.
  const user = await getUser();
  const t = await getTranslations();
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-4 px-4 py-2">
          <span className="font-semibold">{t("common.appName")}</span>
          <div className="ml-auto flex items-center gap-2">
            <LanguageSwitcher />
            <span className="hidden text-sm text-muted-foreground sm:inline" data-testid="account-email">
              {user?.email}
            </span>
            <form action={signOut}>
              <KeepInvite />
              <Button type="submit" variant="outline" size="sm">
                {t("auth.signOut")}
              </Button>
            </form>
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}
