import type { SocialAccount } from "@/lib/channels/adapter";
import { GRAPH_VERSION } from "@/lib/channels/adapters/facebook";
import {
  trimRaw,
  type AnalyticsAdapter,
  type AnalyticsFailure,
  type ImportedMedia,
  type MetricTarget,
  type MetricValues,
  type MetricsResult,
} from "@/lib/channels/analytics";
import {
  FACEBOOK_ANALYTICS_SCOPES,
  failureOf,
  graphGet,
  idOf,
  insightsOf,
  isInvalidParameter,
  isRecord,
  num,
  total,
} from "@/lib/channels/analytics/graph";
import { parseGraphTime } from "@/lib/channels/analytics/instagram";

/**
 * Facebook Page insights (graph.facebook.com, Page token), as checked on
 * 2 December 2026 (docs/platforms/facebook.md, Analytics):
 * - Reels come from GET /{page-id}/video_reels, other videos from /videos.
 * - Video metrics: GET /{video-id}/video_insights. Reels read
 *   blue_reels_play_count (plays without replays) and post_video_*; other
 *   videos read total_video_views and total_video_*. Every
 *   total_video_impressions* metric was removed in v26.
 * - App posts read post_media_view (which replaced the deprecated
 *   post_impressions*) and reactions, plus share and comment counts.
 */

const API = `https://graph.facebook.com/${GRAPH_VERSION}`;

export const REEL_METRICS = [
  "blue_reels_play_count",
  "post_video_avg_time_watched",
  "post_video_view_time",
  "post_video_likes_by_reaction_type",
  "post_video_social_actions",
] as const;
export const VIDEO_METRICS = [
  "total_video_views",
  "total_video_avg_time_watched",
  "total_video_view_total_time",
  "total_video_reactions_by_type_total",
] as const;
export const POST_METRICS = ["post_media_view", "post_reactions_by_type_total"] as const;

/** Reels are listed first, then other videos. */
type Edge = "video_reels" | "videos";
const FULL_FIELDS = "id,description,created_time,updated_time,permalink_url,length";
const BASIC_FIELDS = "id,description,updated_time";

const url = (path: string, query: Record<string, string>) => `${API}/${path}?${new URLSearchParams(query)}`;

function pageId(account: SocialAccount): string {
  return typeof account.meta.pageId === "string" ? account.meta.pageId : account.externalId;
}

interface Cursor {
  edge: Edge;
  after: string | null;
  basic: boolean;
}

function readCursor(cursor: string | null): Cursor {
  try {
    const value = cursor ? (JSON.parse(cursor) as Partial<Cursor>) : {};
    return {
      edge: value.edge === "videos" ? "videos" : "video_reels",
      after: typeof value.after === "string" ? value.after : null,
      basic: value.basic === true,
    };
  } catch {
    return { edge: "video_reels", after: null, basic: false };
  }
}

/** Facebook gives video links as a path on facebook.com. */
function permalinkOf(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  if (value.startsWith("/")) return `https://www.facebook.com${value}`;
  return /^https:\/\/(?:www\.|m\.)?facebook\.com\//.test(value) ? value : null;
}

export function videosOf(text: string, body: Record<string, unknown>, edge: Edge): ImportedMedia[] {
  const items: ImportedMedia[] = [];
  for (const entry of Array.isArray(body.data) ? body.data : []) {
    if (!isRecord(entry)) continue;
    const id = idOf(text, entry);
    const publishedAt = parseGraphTime(entry.created_time) ?? parseGraphTime(entry.updated_time);
    if (!id || !publishedAt) continue;
    const length = num(entry.length);
    items.push({
      externalId: id,
      mediaKind: edge === "video_reels" ? "reel" : "video",
      caption: typeof entry.description === "string" ? entry.description.slice(0, 5000) : "",
      permalink: permalinkOf(entry.permalink_url),
      publishedAt,
      durationSec: length === null ? null : Math.round(length * 10) / 10,
    });
  }
  return items;
}

/** Shares and comments in post_video_social_actions, whatever case the keys come in. */
function actions(value: unknown, kind: "share" | "comment"): number | null {
  if (!isRecord(value)) return null;
  const found = Object.entries(value).find(([name]) => name.toLowerCase() === kind);
  return found ? num(found[1]) : null;
}

const seconds = (value: unknown) => {
  const ms = num(value);
  return ms === null ? null : Math.round(ms / 100) / 10;
};

function videoValues(found: Map<string, unknown>, reel: boolean): MetricValues {
  const raw = trimRaw(Object.fromEntries(found));
  if (reel) {
    const social = found.get("post_video_social_actions");
    return {
      views: num(found.get("blue_reels_play_count")),
      reach: null,
      likes: total(found.get("post_video_likes_by_reaction_type")),
      comments: actions(social, "comment"),
      shares: actions(social, "share"),
      saves: null,
      avgWatchSec: seconds(found.get("post_video_avg_time_watched")),
      watchTimeSec: seconds(found.get("post_video_view_time")),
      raw,
    };
  }
  return {
    views: num(found.get("total_video_views")),
    reach: null,
    likes: total(found.get("total_video_reactions_by_type_total")),
    comments: null,
    shares: null,
    saves: null,
    avgWatchSec: seconds(found.get("total_video_avg_time_watched")),
    watchTimeSec: seconds(found.get("total_video_view_total_time")),
    raw,
  };
}

type One = MetricValues | null | AnalyticsFailure;

async function insights(
  http: typeof fetch,
  token: string,
  path: string,
  set: string,
  metrics: readonly string[],
  unsupported: Set<string>,
  found: string[],
): Promise<Map<string, unknown> | null | AnalyticsFailure> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const wanted = metrics.filter((metric) => !unsupported.has(`${set}:${metric}`));
    if (wanted.length === 0) return null;
    const reply = await graphGet(http, url(path, { metric: wanted.join(","), access_token: token }));
    if (reply.kind === "ok") return insightsOf(reply.body);
    if (!isInvalidParameter(reply) || attempt > 0) return failureOf(reply, "Facebook");
    const refused: string[] = [];
    for (const metric of wanted) {
      const single = await graphGet(http, url(path, { metric, access_token: token }));
      if (isInvalidParameter(single)) refused.push(metric);
      else if (single.kind !== "ok") return failureOf(single, "Facebook");
    }
    // Every metric refused: this item has no insights, which says nothing about the account.
    if (refused.length === wanted.length) return null;
    for (const metric of refused) {
      unsupported.add(`${set}:${metric}`);
      found.push(`${set}:${metric}`);
    }
  }
  return null;
}

async function itemMetrics(http: typeof fetch, token: string, item: MetricTarget, unsupported: Set<string>, found: string[]): Promise<One> {
  if (item.mediaKind === "reel" || item.mediaKind === "video") {
    const reel = item.mediaKind === "reel";
    const result = await insights(http, token, `${item.externalId}/video_insights`, reel ? "reel" : "video", reel ? REEL_METRICS : VIDEO_METRICS, unsupported, found);
    if (result === null) return null;
    if ("ok" in result) return result as AnalyticsFailure;
    return videoValues(result, reel);
  }
  // A Page post the app published.
  const result = await insights(http, token, `${item.externalId}/insights`, "post", POST_METRICS, unsupported, found);
  if (result !== null && "ok" in result) return result as AnalyticsFailure;
  const counts = await graphGet(http, url(item.externalId, { fields: "shares,comments.limit(0).summary(true)", access_token: token }));
  if (counts.kind !== "ok" && !isInvalidParameter(counts)) return failureOf(counts, "Facebook");
  const body = counts.kind === "ok" ? counts.body : {};
  const shares = isRecord(body.shares) ? num(body.shares.count) : null;
  const comments = isRecord(body.comments) && isRecord(body.comments.summary) ? num(body.comments.summary.total_count) : null;
  if (!result && shares === null && comments === null) return null;
  return {
    views: result ? num(result.get("post_media_view")) : null,
    reach: null,
    likes: result ? total(result.get("post_reactions_by_type_total")) : null,
    comments,
    shares,
    saves: null,
    avgWatchSec: null,
    watchTimeSec: null,
    raw: trimRaw({ ...(result ? Object.fromEntries(result) : {}), shares, comments }),
  };
}

export const facebookAnalytics: AnalyticsAdapter = {
  provider: "facebook",
  metrics: true,
  imports: true,
  metricsScopes: FACEBOOK_ANALYTICS_SCOPES,
  primaryMetric: "views",
  batchSize: 20,

  async listMedia(account, cursor, context) {
    const state = readCursor(cursor);
    const query = (basic: boolean) => ({
      fields: basic ? BASIC_FIELDS : FULL_FIELDS,
      limit: "50",
      access_token: account.tokens.accessToken,
      ...(state.after ? { after: state.after } : {}),
    });
    let basic = state.basic;
    let reply = await graphGet(context.fetch, url(`${pageId(account)}/${state.edge}`, query(basic)));
    if (!basic && isInvalidParameter(reply)) {
      basic = true;
      reply = await graphGet(context.fetch, url(`${pageId(account)}/${state.edge}`, query(basic)));
    }
    if (reply.kind !== "ok") return failureOf(reply, "Facebook");
    const paging = isRecord(reply.body.paging) ? reply.body.paging : {};
    const after = isRecord(paging.cursors) && typeof paging.cursors.after === "string" ? paging.cursors.after : null;
    const items = videosOf(reply.text, reply.body, state.edge);
    // Newest first: a page that reaches past the import window ends this edge (Reels go on to /videos).
    const past = items.some((item) => item.publishedAt < context.since);
    let next: string | null = null;
    if (typeof paging.next === "string" && after && !past) next = JSON.stringify({ edge: state.edge, after, basic });
    else if (state.edge === "video_reels") next = JSON.stringify({ edge: "videos", after: null, basic: false });
    return { ok: true, items, next };
  },

  async fetchMetrics(account, items, context): Promise<MetricsResult> {
    const unsupported = new Set(context.unsupported);
    const found: string[] = [];
    const values = new Map<string, MetricValues | null>();
    for (const item of items) {
      const result = await itemMetrics(context.fetch, account.tokens.accessToken, item, unsupported, found);
      if (result && "ok" in result) {
        if (result.code === "invalid") {
          values.set(item.externalId, null);
          continue;
        }
        return values.size || found.length ? { ok: true, values, unsupported: found, stopped: result } : result;
      }
      values.set(item.externalId, result);
    }
    return { ok: true, values, unsupported: found };
  },
};
