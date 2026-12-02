import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { cn } from "cn";

/** Switches between the library's sources and its assets. */
export async function LibraryTabs({ workspace, current }: { workspace: string; current: "sources" | "assets" }) {
  const t = await getTranslations("library.tabs");
  const tabs = [
    { key: "sources", href: `/${workspace}/library` },
    { key: "assets", href: `/${workspace}/library/assets` },
  ] as const;
  return (
    <nav aria-label={t("label")} className="flex gap-1 border-b">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={current === tab.key ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors duration-150",
            current === tab.key
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t(tab.key)}
        </Link>
      ))}
    </nav>
  );
}
