"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "cn";

const TABS = [
  { key: "recommendations", segment: "" },
  { key: "compare", segment: "/compare" },
  { key: "experiments", segment: "/experiments" },
] as const;

/** The strategy pages, as links (each has its own URL). */
export function StrategyTabs({ workspace }: { workspace: string }) {
  const t = useTranslations("strategies.tabs");
  const pathname = usePathname();
  const base = `/${workspace}/strategies`;
  return (
    <nav aria-label={t("label")} className="flex flex-wrap gap-1 border-b">
      {TABS.map((tab) => {
        const href = `${base}${tab.segment}`;
        const current = tab.segment === "" ? pathname === base : pathname.startsWith(href);
        return (
          <Link
            key={tab.key}
            href={href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors duration-150",
              current ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(tab.key)}
          </Link>
        );
      })}
    </nav>
  );
}
