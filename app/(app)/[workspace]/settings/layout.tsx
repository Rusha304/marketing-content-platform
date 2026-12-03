import Link from "next/link";
import { getTranslations } from "next-intl/server";

export default async function SettingsLayout({
  children,
  params,
}: LayoutProps<"/[workspace]/settings">) {
  const { workspace } = await params;
  const t = await getTranslations("settings");
  return (
    <>
      <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
      <nav aria-label={t("title")} className="flex gap-1 border-b text-sm">
        <Link className="rounded-t-md px-3 py-2 hover:bg-muted" href={`/${workspace}/settings`}>
          {t("general")}
        </Link>
        <Link className="rounded-t-md px-3 py-2 hover:bg-muted" href={`/${workspace}/settings/members`}>
          {t("members")}
        </Link>
        <Link className="rounded-t-md px-3 py-2 hover:bg-muted" href={`/${workspace}/settings/accounts`}>
          {t("accounts")}
        </Link>
        <Link className="rounded-t-md px-3 py-2 hover:bg-muted" href={`/${workspace}/settings/approvals`}>
          {t("approvals")}
        </Link>
        {/* Shown to everyone: the layout does not know the role, and the page tells non-owners it is for owners. */}
        <Link className="rounded-t-md px-3 py-2 hover:bg-muted" href={`/${workspace}/settings/activity`}>
          {t("activity")}
        </Link>
      </nav>
      {children}
    </>
  );
}
