import type { SocialAccount } from "@/lib/channels/adapter";
import { IG_API_VERSION } from "@/lib/channels/adapters/instagram";
import {
  trimRaw,
  type AnalyticsAdapter,
  type AnalyticsContext,
  type ImportedMedia,
  type MetricTarget,
  type MetricValues,
  type MetricsResult,
} from "@/lib/channels/analytics";
import {
  failureOf,
  graphGet,
  idOf,
  insightsOf,
  INSTAGRAM_ANALYTICS_SCOPES,
  isInvalidParameter,
  isRecord,
  num,
  safeLink,
} from "@/lib/channels/analytics/graph";

/**
 * Instagram insights through Instagram Login (graph.instagram.com), as
 * checked on 2 December 2026 (docs/platforms/instagram.md, Analytics):
 * - GET /{ig-user-id}/media lists the account's media; videos are imported.
 * - GET /{media-id}/insights?metric=... reads lifetime metrics. Reels and feed
 *   media take different sets. `plays`, `video_views`, `impressions`,
 *   `clips_replays_count` and `ig_reels_aggregated_all_plays_count` are
 *   removed and never asked for.
 * - A metric refused with error 100 is dropped for the account and the call
 *   repeated. An empty answer means no data yet (up to 48 hours) and is null.
 */

const API = `https://graph.instagram.com/${IG_API_VERSION}`;

/** The Reels set (watch times in milliseconds). */
export const REEL_METRICS = [
  "views",
  "reach",
  "likes",
  "comments",
  "shares",
  "saved",
  "total_interactions",
  "ig_reels_avg_watch_time",
  "ig_reels_video_view_total_time",
] as const;
/** Feed media: images, carousels and feed videos. */
export const FEED_METRICS = ["views", "reach", "likes", "comments", "shares", "saved", "total_interactions"] as const;

/** The docs list caption and media_product_type for Facebook Login only; asked for, and dropped if refused. */
const FULL_FIELDS = "id,media_type,media_product_type,caption,permalink,timestamp";
const BASIC_FIELDS = "id,media_type,permalink,timestamp";
const PAGE_SIZE = "50";

const url = (path: string, query: Record<string, string>) => `${API}/${path}?${new URLSearchParams(query)}`;

function igUserId(account: SocialAccount): string {
  return typeof account.meta.igUserId === "string" ? account.meta.igUserId : account.externalId;
}

/** Graph timestamps end in +0000, which not every parser takes. */
export function parseGraphTime(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(date.getTime()) ? null : date;
}

interface Cursor {
  after: string | null;
  basic: boolean;
}

function readCursor(cursor: string | null): Cursor {
  if (!cursor) return { after: null, basic: false };
  try {
    const value = JSON.parse(cursor) as Partial<Cursor>;
    return { after: typeof value.after === "string" ? value.after : null, basic: value.basic === true };
  } catch {
    return { after: null, basic: false };
  }
}

export function mediaOf(text: string, body: Record<string, unknown>): ImportedMedia[] {
  const items: ImportedMedia[] = [];
  for (const entry of Array.isArray(body.data) ? body.data : []) {
    if (!isRecord(entry) || entry.media_type !== "VIDEO") continue;
    const id = idOf(text, entry);
    const publishedAt = parseGraphTime(entry.timestamp);
    if (!id || !publishedAt) continue;
    // Without the product type a video is read with the feed set, which every video supports.
    items.push({
      externalId: id,
      mediaKind: entry.media_product_type === "REELS" ? "reel" : "video",
      caption: typeof entry.caption === "string" ? entry.caption.slice(0, 5000) : "",
      permalink: safeLink(entry.permalink),
      publishedAt,
      durationSec: null,
    });
  }
  return items;
}

function valuesOf(found: Map<string, unknown>): MetricValues {
  const ms = (name: string) => {
    const value = num(found.get(name));
    return value === null ? null : Math.round(value / 100) / 10;
  };
  return {
    views: num(found.get("views")),
    reach: num(found.get("reach")),
    likes: num(found.get("likes")),
    comments: num(found.get("comments")),
    shares: num(found.get("shares")),
    saves: num(found.get("saved")),
    avgWatchSec: ms("ig_reels_avg_watch_time"),
    watchTimeSec: ms("ig_reels_video_view_total_time"),
    raw: trimRaw(Object.fromEntries(found)),
  };
}

/** The set's key in the account's list of unsupported metrics, such as "reel:ig_reels_avg_watch_time". */
const key = (set: string, metric: string) => `${set}:${metric}`;

async function itemMetrics(
  http: typeof fetch,
  token: string,
  item: MetricTarget,
  unsupported: Set<string>,
  found: string[],
): Promise<MetricValues | null | ReturnType<typeof failureOf>> {
  const set = item.mediaKind === "reel" ? "reel" : "feed";
  const wanted = () => (set === "reel" ? REEL_METRICS : FEED_METRICS).filter((metric) => !unsupported.has(key(set, metric)));
  for (let attempt = 0; attempt < 2; attempt++) {
    const metrics = wanted();
    if (metrics.length === 0) return null;
    const reply = await graphGet(http, url(`${item.externalId}/insights`, { metric: metrics.join(","), access_token: token }));
    if (reply.kind === "ok") {
      const values = insightsOf(reply.body);
      return values ? valuesOf(values) : null;
    }
    if (!isInvalidParameter(reply) || attempt > 0) return failureOf(reply, "Instagram");
    // Which metric was refused is not said: try each alone, once.
    const refused: string[] = [];
    for (const metric of metrics) {
      const single = await graphGet(http, url(`${item.externalId}/insights`, { metric, access_token: token }));
      if (isInvalidParameter(single)) refused.push(metric);
      else if (single.kind !== "ok") return failureOf(single, "Instagram");
    }
    // Every metric refused: this media has no insights (inside a carousel, say).
    // That says nothing about the account, so nothing is turned off.
    if (refused.length === metrics.length) return null;
    for (const metric of refused) {
      unsupported.add(key(set, metric));
      found.push(key(set, metric));
    }
  }
  return null;
}

export const instagramAnalytics: AnalyticsAdapter = {
  provider: "instagram",
  metrics: true,
  imports: true,
  metricsScopes: INSTAGRAM_ANALYTICS_SCOPES,
  primaryMetric: "views",
  batchSize: 25,

  async listMedia(account, cursor, context: AnalyticsContext) {
    const state = readCursor(cursor);
    const query = (basic: boolean) => ({
      fields: basic ? BASIC_FIELDS : FULL_FIELDS,
      limit: PAGE_SIZE,
      access_token: account.tokens.accessToken,
      ...(state.after ? { after: state.after } : {}),
    });
    let basic = state.basic;
    let reply = await graphGet(context.fetch, url(`${igUserId(account)}/media`, query(basic)));
    if (!basic && isInvalidParameter(reply)) {
      basic = true;
      reply = await graphGet(context.fetch, url(`${igUserId(account)}/media`, query(basic)));
    }
    if (reply.kind !== "ok") return failureOf(reply, "Instagram");
    const paging = isRecord(reply.body.paging) ? reply.body.paging : {};
    const after = isRecord(paging.cursors) && typeof paging.cursors.after === "string" ? paging.cursors.after : null;
    const items = mediaOf(reply.text, reply.body);
    // Newest first: once a page reaches past the import window, there is nothing more to read.
    const past = items.some((item) => item.publishedAt < context.since);
    const next = typeof paging.next === "string" && after && !past ? JSON.stringify({ after, basic }) : null;
    return { ok: true, items, next };
  },

  async fetchMetrics(account, items, context): Promise<MetricsResult> {
    const unsupported = new Set(context.unsupported);
    const found: string[] = [];
    const values = new Map<string, MetricValues | null>();
    for (const item of items) {
      const result = await itemMetrics(context.fetch, account.tokens.accessToken, item, unsupported, found);
      if (result && "ok" in result) {
        // A refusal for one post (deleted since) is skipped; anything wider stops the batch.
        if (result.code === "invalid") {
          values.set(item.externalId, null);
          continue;
        }
        // What was read so far is kept; the job picks up the rest later.
        return values.size || found.length ? { ok: true, values, unsupported: found, stopped: result } : result;
      }
      values.set(item.externalId, result);
    }
    return { ok: true, values, unsupported: found };
  },
};
