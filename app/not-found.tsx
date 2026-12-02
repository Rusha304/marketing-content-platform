import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">{t("errorPage.title")}</h1>
      <p className="text-muted-foreground">{t("workspace.notFound")}</p>
      <Link href="/" className={buttonVariants({ variant: "outline" })}>
        {t("nav.dashboard")}
      </Link>
    </main>
  );
}
