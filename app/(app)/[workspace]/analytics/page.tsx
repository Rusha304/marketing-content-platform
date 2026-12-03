import { DownloadIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Heatmap } from "@/components/analytics/heatmap";
import { ItemSheet, type ItemDetails } from "@/components/analytics/item-sheet";
import { SyncButton } from "@/components/analytics/sync-button";
import { ItemTypeSelect } from "@/components/analytics/type-select";
import { TypeChart } from "@/components/analytics/type-chart";
import { ViewsChart } from "@/components/analytics/views-chart";
import { ContentTypeBadge } from "@/components/insights/content-type-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { byType, change, filterQuery, heatmap, inPeriod, matchesFilters, RANGES, ranked, readFilters, totals, weeklyViews, type TypeKey } from "@/lib/analytics/board";
import { itemHistory, measurements } from "@/lib/analytics/queries";
import { MEDIA_KINDS } from "@/lib/analytics/strategy";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { env } from "@/lib/env";
import { getWorkspace } from "@/lib/workspaces/queries";
import { cn } from "cn";

/** Rows the board lists; the CSV has them all. */
const SHOWN = 50;

export default async function AnalyticsPage({ params, searchParams }: PageProps<"/[workspace]/analytics">) {
  const workspace = await getWorkspace((await params).workspace);
  const query = await searchParams;
  const filters = readFilters(query);
  const now = new Date();
  const [t, types, kinds, channels, format, locale, data] = await Promise.all([
    getTranslations("analytics"),
    getTranslations("contentTypes"),
    getTranslations("insights.mediaKinds"),
    getTranslations("campaigns.channels"),
    getFormatter(),
    getLocale(),
    measurements(workspace, now),
  ]);
  const base = `/${workspace.id}/analytics`;
  const canEdit = workspace.role !== "reviewer";
  const names = new Intl.DisplayNames([locale], { type: "language", fallback: "code" });
  const languageName = (tag: string) => names.of(tag) ?? tag;
  const labels = Object.fromEntries([...CONTENT_TYPES.map((type) => [type, types(`types.${type}`)]), ["unlabelled", t("unlabelled")]]) as Record<TypeKey, string>;

  const scoped = data.measured.filter((item) => matchesFilters(item, filters));
  const current = scoped.filter((item) => inPeriod(item, now, filters.days));
  const previous = scoped.filter((item) => inPeriod(item, now, filters.days, 1));
  // Comparisons use items at least 14 days old, so they look back at least 90 days whatever the period.
  const comparisonDays = Math.max(filters.days, 90);
  const compared = scoped.filter((item) => inPeriod(item, now, comparisonDays));
  // An empty period has no views rather than views nobody reported.
  const sums = current.length === 0 ? { views: 0, engagements: 0, rate: null, count: 0 } : totals(current);
  const before = totals(previous);
  const languages = [...new Set(data.measured.map((item) => item.language).filter((tag): tag is string => tag !== null))].sort();
  const accountNames = new Map(data.accounts.map((account) => [account.id, account.name]));
  const list = ranked(current);
  const percent = (value: number | null) => (value === null ? "–" : format.number(value, { style: "percent", maximumFractionDigits: 1 }));
  const kpis = [
    { key: "views", value: sums.views, previous: before.views, show: (value: number | null) => (value === null ? t("kpis.notCounted") : format.number(value)) },
    { key: "engagements", value: sums.engagements, previous: before.engagements, show: (value: number | null) => (value === null ? t("kpis.notCounted") : format.number(value)) },
    { key: "rate", value: sums.rate, previous: before.rate, show: percent },
    { key: "items", value: sums.count, previous: before.count, show: (value: number | null) => format.number(value ?? 0) },
  ] as const;

  const selected = typeof query.item === "string" ? data.rows.get(query.item) : undefined;
  let details: ItemDetails | null = null;
  if (selected) {
    const account = data.accounts.find((entry) => entry.id === selected.social_account_id);
    details = {
      id: selected.id,
      caption: selected.caption,
      permalink: selected.permalink,
      provider: selected.provider,
      providerName: channels(selected.provider),
      accountName: account?.name ?? "",
      kind: selected.media_kind,
      publishedAt: selected.published_at,
      language: selected.language,
      contentType: selected.content_type,
      contentTypeSource: selected.content_type_source,
      campaign: selected.campaign_id && data.campaigns.has(selected.campaign_id) ? { id: selected.campaign_id, name: data.campaigns.get(selected.campaign_id)! } : null,
      metrics: {
        views: selected.latest_views,
        reach: selected.latest_reach,
        likes: selected.latest_likes,
        comments: selected.latest_comments,
        shares: selected.latest_shares,
        saves: selected.latest_saves,
        avgWatchSec: selected.latest_avg_watch_sec,
        watchTimeSec: selected.latest_watch_time_sec,
      },
      history: await itemHistory(workspace.id, selected.id),
    };
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && data.accounts.length > 0 && <SyncButton workspace={workspace.id} />}
          {data.measured.length > 0 && (
            <a href={`${base}/export${filterQuery(filters)}`} className={buttonVariants({ variant: "outline", className: "gap-1.5" })} download>
              <DownloadIcon aria-hidden />
              {t("export")}
            </a>
          )}
        </div>
      </div>

      {env().CHANNELS_MOCK && (
        <Alert>
          <AlertDescription>{t("demo")}</AlertDescription>
        </Alert>
      )}

      <section aria-labelledby="accounts-title" className="flex flex-col gap-2">
        <h2 id="accounts-title" className="text-sm font-medium">
          {t("accounts.title")}
        </h2>
        {data.accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("accounts.none")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" data-testid="analytics-accounts">
            {data.accounts.map((account) => {
              const synced = account.sync === "needs_scopes" ? "idle" : (account.sync ?? "idle");
              const status = account.needsScopes ? "needs_scopes" : account.metrics ? synced : "unsupported";
              return (
                <li key={account.id} className="flex min-w-0 flex-col rounded-lg border bg-card px-3 py-2 text-sm" data-sync={status}>
                  <span className="min-w-0 truncate font-medium">
                    {channels(account.provider)} · {account.name}
                  </span>
                  <span className="text-muted-foreground">
                    {status === "ok" && account.lastSyncedAt
                      ? t("accounts.status.ok", { time: format.relativeTime(new Date(account.lastSyncedAt), now) })
                      : t(`accounts.status.${status === "ok" ? "idle" : status}`)}
                    {account.metrics && !account.needsScopes && ` · ${t("accounts.items", { count: account.itemCount })}`}
                  </span>
                  {status === "needs_scopes" && workspace.role === "owner" && (
                    <Link href={`/${workspace.id}/settings/accounts`} className="text-sm underline underline-offset-4">
                      {t("accounts.turnOn")}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {data.measured.length === 0 ? (
        <section className="flex flex-col items-start gap-2 rounded-xl border bg-card p-6" data-testid="analytics-empty">
          <h2 className="font-medium">{t("empty.title")}</h2>
          <p className="max-w-prose text-sm text-muted-foreground">{t("empty.body")}</p>
          {workspace.role === "owner" && (
            <Link href={`/${workspace.id}/settings/accounts`} className={buttonVariants({ variant: "outline" })}>
              {t("empty.action")}
            </Link>
          )}
        </section>
      ) : (
        <>
          <form method="get" action={base} className="flex flex-wrap items-end gap-3" aria-label={t("filters.title")} data-testid="analytics-filters">
            <div className="flex flex-col gap-1 text-sm">
              <label htmlFor="filter-days" className="text-muted-foreground">{t("filters.range")}</label>
              <NativeSelect id="filter-days" name="days" defaultValue={String(filters.days)} className="w-auto">
                {RANGES.map((range) => (
                  <option key={range} value={range}>
                    {t(`filters.ranges.${range}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1 text-sm">
              <label htmlFor="filter-account" className="text-muted-foreground">{t("filters.account")}</label>
              <NativeSelect id="filter-account" name="account" defaultValue={filters.account ?? ""} className="w-auto max-w-56">
                <option value="">{t("filters.allAccounts")}</option>
                {data.accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {channels(account.provider)} · {account.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1 text-sm">
              <label htmlFor="filter-type" className="text-muted-foreground">{t("filters.type")}</label>
              <NativeSelect id="filter-type" name="type" defaultValue={filters.type ?? ""} className="w-auto">
                <option value="">{t("filters.allTypes")}</option>
                {CONTENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {types(`types.${type}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1 text-sm">
              <label htmlFor="filter-language" className="text-muted-foreground">{t("filters.language")}</label>
              <NativeSelect id="filter-language" name="language" defaultValue={filters.language ?? ""} className="w-auto">
                <option value="">{t("filters.allLanguages")}</option>
                {languages.map((tag) => (
                  <option key={tag} value={tag}>
                    {languageName(tag)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1 text-sm">
              <label htmlFor="filter-kind" className="text-muted-foreground">{t("filters.kind")}</label>
              <NativeSelect id="filter-kind" name="kind" defaultValue={filters.kind ?? ""} className="w-auto">
                <option value="">{t("filters.allKinds")}</option>
                {MEDIA_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {kinds(kind)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {data.campaigns.size > 0 && (
              <div className="flex flex-col gap-1 text-sm">
              <label htmlFor="filter-campaign" className="text-muted-foreground">{t("filters.campaign")}</label>
              <NativeSelect id="filter-campaign" name="campaign" defaultValue={filters.campaign ?? ""} className="w-auto max-w-56">
                  <option value="">{t("filters.allCampaigns")}</option>
                  {[...data.campaigns].map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <Button type="submit" variant="outline">
              {t("filters.apply")}
            </Button>
            <Link href={base} className="self-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              {t("filters.reset")}
            </Link>
          </form>

          <section aria-labelledby="kpi-title" className="flex flex-col gap-2">
            <h2 id="kpi-title" className="sr-only">
              {t("kpis.title")}
            </h2>
            <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="analytics-kpis">
              {kpis.map((kpi) => {
                const delta = change(kpi.value, kpi.previous);
                return (
                  <li key={kpi.key} className="flex flex-col gap-3 rounded-xl border bg-card p-4" data-kpi={kpi.key}>
                    <span className="text-sm text-muted-foreground">{t(`kpis.${kpi.key}`)}</span>
                    {kpi.value === null ? (
                      <span className="text-sm">{kpi.show(kpi.value)}</span>
                    ) : (
                      <span className="text-[1.75rem] leading-none font-medium tracking-tight tabular-nums">{kpi.show(kpi.value)}</span>
                    )}
                    {previous.length === 0 ? (
                      <span className="text-xs text-muted-foreground">{t("kpis.noEarlier")}</span>
                    ) : (
                      delta !== null && (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {t("kpis.change", { change: format.number(delta, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0 }), days: filters.days })}
                        </span>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
            {current.some((item) => !item.mature) && (
              <p className="text-xs text-muted-foreground">{t("kpis.maturing", { count: current.filter((item) => !item.mature).length })}</p>
            )}
            {data.truncated && <p className="text-xs text-muted-foreground">{t("truncated", { count: data.measured.length })}</p>}
          </section>

          <div className="grid gap-6 xl:grid-cols-2">
            <section aria-labelledby="views-title" className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-5">
              <div className="flex flex-col gap-1">
                <h2 id="views-title" className="font-medium">
                  {t("views.title")}
                </h2>
                <p className="text-xs text-muted-foreground">{t("views.note")}</p>
              </div>
              <ViewsChart weeks={weeklyViews(current, now, filters.days, workspace.timezone)} labels={labels} items={current.length} />
            </section>
            <section aria-labelledby="types-title" className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-5">
              <h2 id="types-title" className="font-medium">
                {t("byType.title")}
              </h2>
              {comparisonDays > filters.days && <p className="text-xs text-muted-foreground">{t("comparisonWindow", { days: comparisonDays })}</p>}
              <TypeChart rows={byType(compared)} labels={labels} maturing={compared.filter((item) => !item.mature).length} />
            </section>
          </div>

          <section aria-labelledby="heatmap-title" className="flex flex-col gap-3 rounded-xl border bg-card p-5">
            <h2 id="heatmap-title" className="font-medium">
              {t("heatmap.title")}
            </h2>
            {comparisonDays > filters.days && <p className="text-xs text-muted-foreground">{t("comparisonWindow", { days: comparisonDays })}</p>}
            <Heatmap cells={heatmap(compared)} timeZone={workspace.timezone} />
          </section>

          <section aria-labelledby="list-title" className="flex flex-col gap-3 rounded-xl border bg-card p-5">
            <div className="flex flex-col gap-1">
              <h2 id="list-title" className="font-medium">
                {t("leaderboard.title")}
              </h2>
              <p className="text-sm text-muted-foreground">{t("leaderboard.description")}</p>
            </div>
            {list.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("leaderboard.none")}</p>
            ) : (
              <>
                <table className="w-full text-sm" data-testid="leaderboard">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th scope="col" className="py-2 pr-3 font-medium">{t("leaderboard.columns.item")}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">{t("leaderboard.columns.type")}</th>
                      <th scope="col" className="hidden py-2 pr-3 font-medium lg:table-cell">{t("leaderboard.columns.account")}</th>
                      <th scope="col" className="hidden py-2 pr-3 font-medium md:table-cell">{t("leaderboard.columns.published")}</th>
                      <th scope="col" className="py-2 pr-3 text-right font-medium">{t("leaderboard.columns.views")}</th>
                      <th scope="col" className="hidden py-2 pr-3 text-right font-medium sm:table-cell">{t("leaderboard.columns.rate")}</th>
                      <th scope="col" className="hidden py-2 text-right font-medium sm:table-cell">{t("leaderboard.columns.lift")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.slice(0, SHOWN).map((item) => {
                      const row = data.rows.get(item.id)!;
                      const caption = row.caption.trim().split("\n")[0]?.slice(0, 120);
                      const name = caption || t("leaderboard.noCaption");
                      return (
                        <tr key={item.id} className="border-b align-top last:border-0" data-testid="leaderboard-row" data-item={item.id} data-content-type={item.contentType ?? ""}>
                          <td className="max-w-0 py-2 pr-3">
                            <Link
                              href={`${base}${filterQuery(filters, { item: item.id })}`}
                              scroll={false}
                              // The caption in its own language, so a Korean page's keep-all does not hold
                              // unspaced Japanese or Chinese on one line wider than the cell.
                              lang={caption ? (item.language ?? undefined) : undefined}
                              className="line-clamp-2 underline-offset-4 [overflow-wrap:anywhere] hover:underline"
                              title={row.caption}
                            >
                              {name}
                            </Link>
                            <span className="text-xs text-muted-foreground">
                              {kinds(item.mediaKind)} · {t(`leaderboard.origin.${row.origin}`)}
                              {!item.mature && ` · ${t("leaderboard.maturing")}`}
                            </span>
                          </td>
                          <td className="py-2 pr-3">
                            {/* Editors change it here on wider screens, and in the item's details on phones. */}
                            <span className={cn(canEdit && "sm:hidden")}>
                              {item.contentType ? <ContentTypeBadge type={item.contentType} label={labels[item.contentType]} /> : labels.unlabelled}
                            </span>
                            {canEdit && (
                              <div className="hidden sm:block">
                                <ItemTypeSelect workspace={workspace.id} item={item.id} type={item.contentType} name={name} />
                              </div>
                            )}
                          </td>
                          <td className="hidden max-w-40 truncate py-2 pr-3 lg:table-cell">
                            {channels(item.provider)} · {accountNames.get(item.accountId)}
                          </td>
                          <td className="hidden py-2 pr-3 tabular-nums md:table-cell">
                            {format.dateTime(item.publishedAt, { dateStyle: "medium", timeZone: workspace.timezone })}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{item.views === null ? "–" : format.number(item.views)}</td>
                          <td className="hidden py-2 pr-3 text-right tabular-nums sm:table-cell">{percent(item.engagementRate)}</td>
                          <td className={cn("hidden py-2 text-right tabular-nums sm:table-cell", !item.mature && "text-muted-foreground")}>
                            {item.lift === null ? "–" : `${format.number(item.lift, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}×`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {list.length > SHOWN && <p className="text-sm text-muted-foreground">{t("leaderboard.showing", { shown: SHOWN, total: list.length })}</p>}
              </>
            )}
          </section>
        </>
      )}

      {details && (
        <ItemSheet
          item={details}
          closeHref={`${base}${filterQuery(filters)}`}
          workspace={workspace.id}
          timeZone={workspace.timezone}
          typeControl={canEdit ? <ItemTypeSelect workspace={workspace.id} item={details.id} type={details.contentType} name={details.caption.slice(0, 120) || t("leaderboard.noCaption")} /> : null}
        />
      )}
    </>
  );
}
