"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { ChartFrame } from "@/components/analytics/chart-frame";
import { Sparkline } from "@/components/analytics/sparkline";
import { ContentTypeBadge } from "@/components/insights/content-type-badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ContentType, LabelSource } from "@/lib/analytics/taxonomy";

export interface ItemDetails {
  id: string;
  caption: string;
  permalink: string | null;
  provider: string;
  providerName: string;
  accountName: string;
  kind: string;
  publishedAt: string;
  language: string | null;
  contentType: ContentType | null;
  contentTypeSource: LabelSource | null;
  campaign: { id: string; name: string } | null;
  metrics: { views: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; avgWatchSec: number | null; watchTimeSec: number | null };
  history: { day: string; views: number }[];
}

/**
 * One item's details in a side sheet, opened by its link on the board
 * (?item=…) so it has a URL. Closing goes back to the board as it was.
 */
export function ItemSheet({
  item,
  closeHref,
  workspace,
  timeZone,
  typeControl,
}: {
  item: ItemDetails;
  closeHref: string;
  workspace: string;
  timeZone: string;
  /** Owners and editors can correct the type here too (the only place on phones). */
  typeControl: ReactNode;
}) {
  const t = useTranslations("analytics.item");
  const types = useTranslations("contentTypes");
  const kinds = useTranslations("insights.mediaKinds");
  const format = useFormatter();
  const router = useRouter();
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeZone });
  const day = (value: string) => format.dateTime(new Date(`${value}T00:00:00Z`), { month: "short", day: "numeric", timeZone: "UTC" });
  const number = (value: number | null) => (value === null ? t("notReported") : format.number(value));
  const seconds = (value: number | null) => (value === null ? t("notReported") : t("seconds", { value: format.number(value, { maximumFractionDigits: 1 }) }));
  const locale = useLocale();
  const language = item.language ? (new Intl.DisplayNames([locale], { type: "language", fallback: "code" }).of(item.language) ?? item.language) : null;
  const first = item.history[0];
  const last = item.history.at(-1);
  const trend =
    !first || !last
      ? t("sparklineNone")
      : item.history.length === 1
        ? t("sparklineOne", { views: format.number(first.views), date: day(first.day) })
        : t("sparklineSummary", { first: format.number(first.views), from: day(first.day), last: format.number(last.views), to: day(last.day) });
  const rows: [string, string][] = [
    [t("metrics.views"), number(item.metrics.views)],
    [t("metrics.reach"), number(item.metrics.reach)],
    [t("metrics.likes"), number(item.metrics.likes)],
    [t("metrics.comments"), number(item.metrics.comments)],
    [t("metrics.shares"), number(item.metrics.shares)],
    [t("metrics.saves"), number(item.metrics.saves)],
    [t("metrics.avgWatch"), seconds(item.metrics.avgWatchSec)],
    [t("metrics.watchTime"), seconds(item.metrics.watchTimeSec)],
  ];

  return (
    <Sheet open onOpenChange={(open) => !open && router.push(closeHref, { scroll: false })}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md" data-testid="item-sheet">
        <SheetHeader>
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription lang={item.caption ? (item.language ?? undefined) : undefined} className="line-clamp-4 whitespace-pre-line">
            {item.caption || t("notReported")}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-5 px-4 pb-6">
          <section className="flex flex-col gap-2" aria-labelledby={`${item.id}-trend`}>
            <h3 id={`${item.id}-trend`} className="text-sm font-medium">
              {t("sparkline")}
            </h3>
            <ChartFrame
              summary={trend}
              chart={() => <Sparkline points={item.history} label={trend} />}
              table={
                <table className="w-full text-sm">
                  <caption className="sr-only">{t("sparkline")}</caption>
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th scope="col" className="py-1.5 pr-3 font-medium">{t("day")}</th>
                      <th scope="col" className="py-1.5 text-right font-medium">{t("metrics.views")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.history.map((point) => (
                      <tr key={point.day} className="border-b last:border-0">
                        <th scope="row" className="py-1.5 pr-3 text-left font-normal tabular-nums">{day(point.day)}</th>
                        <td className="py-1.5 text-right tabular-nums">{format.number(point.views)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              }
            />
          </section>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{t("type")}</dt>
            <dd>
              {item.contentType ? <ContentTypeBadge type={item.contentType} label={types(`types.${item.contentType}`)} /> : types("post.none")}
              {item.contentTypeSource && <span className="block text-muted-foreground">{types(`sources.${item.contentTypeSource}`)}</span>}
            </dd>
            <dt className="text-muted-foreground">{t("account")}</dt>
            <dd className="min-w-0 truncate">
              {item.providerName} · {item.accountName}
            </dd>
            <dt className="text-muted-foreground">{t("kind")}</dt>
            <dd>{kinds(item.kind as "reel")}</dd>
            <dt className="text-muted-foreground">{t("posted")}</dt>
            <dd className="tabular-nums">{date(item.publishedAt)}</dd>
            {language && (
              <>
                <dt className="text-muted-foreground">{t("language")}</dt>
                <dd>{language}</dd>
              </>
            )}
            {item.campaign && (
              <>
                <dt className="text-muted-foreground">{t("campaign")}</dt>
                <dd className="min-w-0">
                  <a href={`/${workspace}/campaigns/${item.campaign.id}`} className="underline-offset-4 hover:underline">
                    {item.campaign.name}
                  </a>
                </dd>
              </>
            )}
          </dl>
          {typeControl && <div className="-mt-2">{typeControl}</div>}
          {item.permalink && (
            <a href={item.permalink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 self-start text-sm underline-offset-4 hover:underline">
              {t("open", { provider: item.providerName })}
              <ExternalLinkIcon aria-hidden className="size-4" />
            </a>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
