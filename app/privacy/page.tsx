import Link from "next/link";
import { getTranslations } from "next-intl/server";

/** What the app keeps about connected accounts, and how it is removed. Public: platforms link here. */
export default async function PrivacyPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const { deleted } = await searchParams;
  const t = await getTranslations("privacy");
  return (
    <main id="main" className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
      {deleted && /^[0-9a-f]{16}$/.test(deleted) && (
        <p role="status" className="rounded-md border p-3">
          {t("deleted", { code: deleted })}
        </p>
      )}
      <p>{t("intro")}</p>
      <h2 className="text-lg font-semibold">{t("accountsTitle")}</h2>
      <p>{t("accounts")}</p>
      <h2 className="text-lg font-semibold">{t("removeTitle")}</h2>
      <p>{t("remove")}</p>
      <h2 className="text-lg font-semibold">{t("aiTitle")}</h2>
      <p>{t("ai")}</p>
      <Link href="/login" className="self-start underline underline-offset-4">
        {t("back")}
      </Link>
    </main>
  );
}
