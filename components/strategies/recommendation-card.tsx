import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { DismissRecommendation } from "@/components/strategies/recommendation-actions";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { Evidence, RecommendationKind } from "@/lib/analytics/recommend";
import { cn } from "cn";

export interface CardData {
  id: string;
  kind: RecommendationKind;
  metric: "views" | "engagement";
  value: Record<string, string>;
  evidence: Evidence;
  phrasing: { en?: { headline: string; body: string }; ko?: { headline: string; body: string } };
  phrasedBy: "model" | "template";
  actual: Actual | null;
}

/** What campaigns started from a card did, and the card's estimate when the first one was recorded. */
export interface Actual {
  n: number;
  median: number | null;
  maturing: number;
  campaigns: number;
  predicted?: number | null;
}

/** "Campaigns from this: 1.8× against 2.1× predicted, across 6 mature items", or that results are still to come. */
export async function ActualResult({ actual }: { actual: Actual }) {
  const t = await getTranslations("strategies.recommendations");
  const format = await getFormatter();
  const times = (value: number) => `${format.number(value, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}×`;
  if (actual.n === 0 || actual.median === null) return <>{t("actualWaiting")}</>;
  return (
    <>
      {actual.predicted != null
        ? t("actualAgainst", { lift: times(actual.median), predicted: times(actual.predicted), count: actual.n })
        : t("actual", { lift: times(actual.median), count: actual.n })}
    </>
  );
}

/**
 * One recommendation. Every number on the card comes from its evidence; a
 * model's wording, when there is one, only explains them, and it passed the
 * number check before it was saved.
 */
export async function RecommendationCard({
  card,
  subject,
  locale,
  workspace,
  canEdit,
}: {
  card: CardData;
  subject: string;
  locale: "en" | "ko";
  workspace: string;
  canEdit: boolean;
}) {
  const t = await getTranslations("strategies.recommendations");
  const format = await getFormatter();
  const times = (value: number | null) => (value === null ? "–" : `${format.number(value, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}×`);
  const { evidence } = card;
  const worded = card.phrasing[locale];
  const headline = worded?.headline ?? t(`headline.${card.kind}`, { subject });
  const body = worded?.body ?? t(`body.${card.metric}`, { count: evidence.n, lift: times(evidence.median) });
  const slots = evidence.slots
    .map((slot) =>
      format.dateTime(new Date(Date.UTC(2023, 0, 1 + slot.weekday, slot.hour)), { weekday: "short", hour: "numeric", timeZone: "UTC" }),
    )
    .join(", ");
  const creates = canEdit && card.kind !== "do_less" && Boolean(card.value.content_type);

  return (
    <article className="flex flex-col gap-3 rounded-xl border bg-card p-5" data-testid="recommendation" data-kind={card.kind} data-key={`${card.metric}:${Object.entries(card.value).map(([k, v]) => `${k}=${v}`).join("&")}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={card.kind === "do_less" ? "outline" : "secondary"}>{t(`kinds.${card.kind}`)}</Badge>
        <span className="text-xs text-muted-foreground">{t(`metrics.${card.metric}`)}</span>
        <span className="text-xs text-muted-foreground">· {t(`confidence.${evidence.confidence}`)}</span>
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="font-medium text-balance">{headline}</h3>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm tabular-nums">
        <dt className="text-muted-foreground">{t("predictedLabel")}</dt>
        <dd className="font-medium">{times(evidence.shrunk)}</dd>
        <dt className="text-muted-foreground">n</dt>
        <dd>
          {format.number(evidence.n)}
          {evidence.maturing > 0 && <span className="text-muted-foreground"> · {t("maturing", { count: evidence.maturing })}</span>}
        </dd>
      </dl>
      <p className="text-xs text-muted-foreground tabular-nums">
        {evidence.low !== null && evidence.high !== null ? t("interval", { low: times(evidence.low), high: times(evidence.high) }) : t("noInterval")}
        {slots && ` · ${t("slots", { times: slots })}`}
      </p>
      {card.actual && (
        <p className={cn("text-sm", card.actual.n === 0 && "text-muted-foreground")} data-testid="recommendation-actual">
          <ActualResult actual={card.actual} />
        </p>
      )}
      {card.phrasedBy === "model" && worded && <p className="text-xs text-muted-foreground">{t("wordedBy")}</p>}
      {canEdit && (
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {creates && (
            <Link href={`/${workspace}/campaigns/new?recommendation=${card.id}`} className={buttonVariants({ size: "sm" })}>
              {t("create")}
            </Link>
          )}
          <DismissRecommendation workspace={workspace} recommendation={card.id} />
        </div>
      )}
    </article>
  );
}
