import type { Measured } from "@/lib/analytics/measure";
import { bootstrapInterval, confidenceLabel, mannWhitney, mean, median, MIN_ITEMS, shrink, type Confidence } from "@/lib/analytics/stats";
import { logLift } from "@/lib/analytics/strategy";

/**
 * Recommendations, computed only from measured results: no model decides
 * anything here (a model may only phrase a card, and its numbers are checked).
 *
 * Per dimension, and for the pairs content type × language and content type
 * × channel, each group's log lift is shrunk towards the workspace average
 * (empirical Bayes, k = 5). Then:
 * - Do more: n >= 8, the lower end of the 90% interval above 1.1;
 * - Do less: n >= 5, the upper end below 0.9;
 * - Try this: thin data (2 to 7 items) that looks promising.
 * Anything else, including any group under 2 items, gives nothing.
 */

export const SINGLE_DIMENSIONS = ["content_type", "media_kind", "language", "provider", "weekday", "daypart", "tone"] as const;
export type Dimension = (typeof SINGLE_DIMENSIONS)[number];
export const PAIRS: [Dimension, Dimension][] = [
  ["content_type", "language"],
  ["content_type", "provider"],
];
export const METRICS = ["views", "engagement"] as const;
export type InsightMetric = (typeof METRICS)[number];
export type RecommendationKind = "do_more" | "do_less" | "try";

export const SHRINK_K = 5;
const DO_MORE_N = 8;
const DO_MORE_LOW = 1.1;
const DO_LESS_HIGH = 0.9;
const TRY_MEDIAN = 1.25;
/** Below this many measured items in all, nothing is recommended. */
export const MIN_UNIVERSE = 10;
export const MAX_RECOMMENDATIONS = 8;

export interface Evidence {
  metric: InsightMetric;
  n: number;
  maturing: number;
  /** Median lift of the group, its 90% interval, and the shrunk estimate. */
  median: number;
  low: number | null;
  high: number | null;
  shrunk: number;
  /** Against everything else measured. */
  p: number | null;
  confidence: Confidence;
  itemIds: string[];
  /** Posting times of the group's better results, in the workspace's zone. */
  slots: { weekday: number; hour: number }[];
  from: string;
  to: string;
}

export interface Recommendation {
  /** Stable per workspace: the metric, dimensions and values. */
  key: string;
  kind: RecommendationKind;
  metric: InsightMetric;
  dimension: string;
  value: Record<string, string>;
  evidence: Evidence;
  score: number;
}

function valueOf(item: Measured, dimension: Dimension): string | null {
  switch (dimension) {
    case "content_type":
      return item.contentType;
    case "media_kind":
      return item.mediaKind;
    case "language":
      return item.language;
    case "provider":
      return item.provider;
    case "weekday":
      return String(item.weekday);
    case "daypart":
      return item.daypart;
    case "tone":
      return item.tone;
  }
}

const metricOf = (item: Measured, metric: InsightMetric) => (metric === "views" ? item.lift : item.rateLift);

interface Group {
  dimensions: Dimension[];
  value: Record<string, string>;
  items: Measured[];
}

function groupBy(items: Measured[], dimensions: Dimension[]): Group[] {
  const groups = new Map<string, Group>();
  for (const item of items) {
    const values = dimensions.map((dimension) => valueOf(item, dimension));
    if (values.some((value) => value === null)) continue;
    const key = values.join("|");
    const group = groups.get(key) ?? { dimensions, value: Object.fromEntries(dimensions.map((d, i) => [d, values[i]!])), items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => JSON.stringify(a.value).localeCompare(JSON.stringify(b.value)));
}

/** The posting times of the group's results above its own median, most frequent first. */
function slotsOf(items: Measured[], metric: InsightMetric): { weekday: number; hour: number }[] {
  const values = items.map((item) => metricOf(item, metric)!);
  const middle = median(values) ?? 0;
  const counts = new Map<string, { weekday: number; hour: number; count: number }>();
  for (const item of items) {
    if (metricOf(item, metric)! < middle) continue;
    const key = `${item.weekday}:${item.hour}`;
    const slot = counts.get(key) ?? { weekday: item.weekday, hour: item.hour, count: 0 };
    slot.count++;
    counts.set(key, slot);
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.weekday - b.weekday || a.hour - b.hour)
    .slice(0, 3)
    .map(({ weekday, hour }) => ({ weekday, hour }));
}

interface Assessed {
  group: Group;
  kind: RecommendationKind | null;
  evidence: Evidence;
  shrunkLog: number;
}

function assess(group: Group, universe: Measured[], all: Measured[], metric: InsightMetric, prior: number): Assessed {
  const lifts = group.items.map((item) => metricOf(item, metric)!);
  const logs = lifts.map(logLift);
  const n = lifts.length;
  const shrunkLog = shrink(logs, prior, SHRINK_K);
  const shrunk = Math.exp(shrunkLog);
  const middle = median(lifts)!;
  const interval = n >= MIN_ITEMS ? bootstrapInterval(lifts, { salt: `${metric}:${JSON.stringify(group.value)}` }) : null;
  const inGroup = new Set(group.items.map((item) => item.id));
  const rest = universe.filter((item) => !inGroup.has(item.id)).map((item) => logLift(metricOf(item, metric)!));
  const test = n >= MIN_ITEMS && rest.length >= MIN_ITEMS ? mannWhitney(logs, rest) : null;
  const low = interval?.low ?? null;
  const high = interval?.high ?? null;

  let kind: RecommendationKind | null = null;
  if (n >= DO_MORE_N && low !== null && low > DO_MORE_LOW && shrunk > DO_MORE_LOW) kind = "do_more";
  else if (n >= MIN_ITEMS && high !== null && high < DO_LESS_HIGH && shrunk < DO_LESS_HIGH) kind = "do_less";
  else if (n >= 2 && n < DO_MORE_N && middle > TRY_MEDIAN && shrunk > 1.05) kind = "try";

  const times = group.items.map((item) => item.publishedAt.getTime());
  const maturing = all.filter(
    (item) => !item.mature && group.dimensions.every((dimension) => valueOf(item, dimension) === group.value[dimension]),
  ).length;
  return {
    group,
    kind,
    shrunkLog,
    evidence: {
      metric,
      n,
      maturing,
      median: middle,
      low,
      high,
      shrunk,
      p: test?.p ?? null,
      confidence: confidenceLabel({ n, p: test?.p ?? null, low, high }),
      itemIds: [...group.items]
        .sort((a, b) => metricOf(b, metric)! - metricOf(a, metric)! || a.id.localeCompare(b.id))
        .slice(0, 20)
        .map((item) => item.id),
      slots: slotsOf(group.items, metric),
      from: new Date(Math.min(...times)).toISOString(),
      to: new Date(Math.max(...times)).toISOString(),
    },
  };
}

/**
 * Every recommendation the measured items support, strongest first, at most
 * `limit` of them. Pure and deterministic.
 */
export function recommend(all: readonly Measured[], limit = MAX_RECOMMENDATIONS): Recommendation[] {
  const found: Recommendation[] = [];
  for (const metric of METRICS) {
    const universe = all.filter((item) => item.mature && metricOf(item, metric) !== null);
    if (universe.length < MIN_UNIVERSE) continue;
    const prior = mean(universe.map((item) => logLift(metricOf(item, metric)!)))!;
    const singles = new Map<string, Assessed>();
    for (const dimension of SINGLE_DIMENSIONS) {
      for (const group of groupBy(universe, [dimension])) {
        const assessed = assess(group, universe, [...all], metric, prior);
        singles.set(`${dimension}=${group.value[dimension]}`, assessed);
        if (assessed.kind) found.push(toRecommendation(assessed, metric));
      }
    }
    for (const pair of PAIRS) {
      for (const group of groupBy(universe, pair)) {
        const assessed = assess(group, universe, [...all], metric, prior);
        if (!assessed.kind) continue;
        // A pair is worth a card only when it says more than either half alone.
        const parents = pair.map((dimension) => singles.get(`${dimension}=${group.value[dimension]}`)!);
        const better = parents.every((parent) =>
          assessed.kind === "do_less" ? assessed.shrunkLog < parent.shrunkLog + Math.log(0.9) : assessed.shrunkLog > parent.shrunkLog + Math.log(1.1),
        );
        if (better) found.push(toRecommendation(assessed, metric));
      }
    }
  }
  const order: Record<RecommendationKind, number> = { do_more: 0, do_less: 1, try: 2 };
  return found
    .sort((a, b) => order[a.kind] - order[b.kind] || b.score - a.score || a.key.localeCompare(b.key))
    .slice(0, limit);
}

function toRecommendation(assessed: Assessed, metric: InsightMetric): Recommendation {
  const dimension = assessed.group.dimensions.join("+");
  const value = assessed.group.value;
  return {
    key: `${metric}:${assessed.group.dimensions.map((d) => `${d}=${value[d]}`).join("&")}`,
    kind: assessed.kind!,
    metric,
    dimension,
    value,
    evidence: assessed.evidence,
    score: Math.abs(assessed.shrunkLog) * Math.sqrt(assessed.evidence.n),
  };
}
