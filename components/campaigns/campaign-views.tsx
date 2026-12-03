import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { cn } from "cn";

const VIEWS = ["posts", "languages"] as const;

/** The campaign's two views: its posts, and its languages side by side. Shown when a campaign has more than one language. */
export async function CampaignViews({ workspace, campaign, current }: { workspace: string; campaign: string; current: (typeof VIEWS)[number] }) {
  const t = await getTranslations("campaigns.languages");
  const base = `/${workspace}/campaigns/${campaign}`;
  return (
    <nav aria-label={t("tabsLabel")} className="flex gap-1 overflow-x-auto border-b">
      {VIEWS.map((view) => (
        <Link
          key={view}
          href={view === "posts" ? base : `${base}/languages`}
          aria-current={current === view ? "page" : undefined}
          className={cn(
            "-mb-px flex shrink-0 items-center border-b-2 px-3 py-2 text-sm font-medium transition-colors duration-150",
            current === view ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
          data-testid={`campaign-view-${view}`}
        >
          {t(view === "posts" ? "postsTab" : "tab")}
        </Link>
      ))}
    </nav>
  );
}
