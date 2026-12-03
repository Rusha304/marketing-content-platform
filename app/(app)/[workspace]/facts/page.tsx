import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Pager } from "@/components/app/pager";
import { ConflictCard } from "@/components/facts/conflict-card";
import { ReviewTable } from "@/components/facts/review-table";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { buttonVariants } from "@/components/ui/button";
import { limits } from "@/lib/config";
import { FACT_TABS, isFactTab, listFacts, openConflicts, type FactTab } from "@/lib/facts/queries";
import { getWorkspace } from "@/lib/workspaces/queries";
import { cn } from "cn";

export default async function FactsPage({ params, searchParams }: PageProps<"/[workspace]/facts">) {
  const workspace = await getWorkspace((await params).workspace);
  const query = await searchParams;
  const tab: FactTab = isFactTab(query.tab) ? query.tab : "needs-person";
  const requested = Math.floor(Number(query.page ?? 1)) || 1;
  const [list, conflicts, t] = await Promise.all([listFacts(workspace.id, tab, requested), openConflicts(workspace.id), getTranslations("facts")]);
  const canEdit = workspace.role !== "reviewer";
  const base = `/${workspace.id}/facts`;
  const tabHref = (target: FactTab) => (target === "needs-person" ? base : `${base}?tab=${target}`);
  const pageHref = (target: number) => {
    const params = new URLSearchParams();
    if (tab !== "needs-person") params.set("tab", tab);
    if (target > 1) params.set("page", String(target));
    const search = params.toString();
    return search ? `${base}?${search}` : base;
  };
  const nothingYet = FACT_TABS.every((key) => list.counts[key] === 0);

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">{t("review.description")}</p>
      </div>
      <AutoRefresh active={list.checking} />

      {conflicts.length > 0 && (
        <section aria-labelledby="conflicts-title" className="flex flex-col gap-3" data-testid="conflicts">
          <div className="flex flex-col gap-1">
            <h2 id="conflicts-title" tabIndex={-1} className="text-lg font-medium">
              {t("conflicts.title")}
            </h2>
            <p className="max-w-2xl text-sm text-muted-foreground">{t("conflicts.description")}</p>
          </div>
          {conflicts.map((conflict) => (
            <ConflictCard key={conflict.id} workspace={workspace.id} conflict={conflict} canEdit={canEdit} />
          ))}
        </section>
      )}

      {nothingYet ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-6">
          <p className="text-sm text-muted-foreground">{t("review.noSources")}</p>
          <Link href={`/${workspace.id}/library`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            {t("review.toLibrary")}
          </Link>
        </div>
      ) : (
        <section className="flex flex-col gap-3" aria-labelledby="facts-tab-title">
          <nav aria-label={t("review.tabsLabel")} className="flex gap-1 overflow-x-auto border-b">
            {FACT_TABS.map((key) => (
              <Link
                key={key}
                href={tabHref(key)}
                aria-current={tab === key ? "page" : undefined}
                className={cn(
                  "-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors duration-150",
                  tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
                data-testid={`facts-tab-${key}`}
              >
                {t(`review.tabs.${key}`)}
                <span className="rounded-md bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{list.counts[key]}</span>
              </Link>
            ))}
          </nav>
          <h2 id="facts-tab-title" tabIndex={-1} className="sr-only">
            {t(`review.tabs.${tab}`)}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t(`review.help.${tab}`)}</p>
          {!canEdit && <p className="text-sm text-muted-foreground">{t("review.readOnly")}</p>}
          {list.facts.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground" data-testid="facts-empty">
              {t(`review.empty.${tab}`)}
            </p>
          ) : (
            <ReviewTable workspace={workspace.id} facts={list.facts} tab={tab} canEdit={canEdit} />
          )}
          <Pager
            label={t("review.pagination")}
            page={list.page}
            pageCount={list.pageCount}
            pageSize={limits.library.pageSize}
            total={list.total}
            href={pageHref}
            testId="facts-showing"
          />
        </section>
      )}
    </>
  );
}
