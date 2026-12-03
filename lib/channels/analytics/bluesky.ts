import { trimRaw, type AnalyticsAdapter, type MetricValues } from "@/lib/channels/analytics";
import { isRecord, num } from "@/lib/channels/analytics/graph";

/**
 * Bluesky counts for the app's own posts, from the public AppView's
 * app.bsky.feed.getPosts (at most 25 at-uris a call, no sign-in), as checked
 * on 2 December 2026 (docs/platforms/bluesky.md, Analytics). Bluesky shows
 * view counts only to the author, so its primary metric is engagements.
 */

const APPVIEW = "https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts";
const TIMEOUT_MS = 15_000;

export const blueskyAnalytics: AnalyticsAdapter = {
  provider: "bluesky",
  metrics: true,
  imports: false,
  metricsScopes: [],
  primaryMetric: "engagements",
  batchSize: 25,

  async listMedia() {
    return { ok: true, items: [], next: null };
  },

  async fetchMetrics(_account, items, context) {
    const uris = items.map((item) => item.externalId).filter((uri) => /^at:\/\/[^\s]{1,300}$/.test(uri)).slice(0, 25);
    const values = new Map<string, MetricValues | null>(items.map((item) => [item.externalId, null]));
    if (uris.length === 0) return { ok: true, values, unsupported: [] };
    const query = new URLSearchParams();
    for (const uri of uris) query.append("uris", uri);
    let response: Response;
    let body: unknown;
    try {
      response = await context.fetch(`${APPVIEW}?${query}`, { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
      body = await response.json().catch(() => null);
    } catch {
      return { ok: false, code: "network", message: "Could not reach Bluesky." };
    }
    if (response.status === 429) {
      const reset = Number(response.headers.get("ratelimit-reset"));
      const wait = Number.isFinite(reset) && reset > 0 ? Math.min(Math.max(reset - Math.floor(context.now.getTime() / 1000), 60), 3600) : 900;
      return { ok: false, code: "rate_limited", retryAfterSec: wait, message: "Bluesky is limiting requests right now." };
    }
    if (response.status >= 500) return { ok: false, code: "server", message: "Bluesky had a problem on its side." };
    if (!response.ok || !isRecord(body) || !Array.isArray(body.posts)) return { ok: false, code: "invalid", message: "Bluesky refused the request." };
    for (const post of body.posts) {
      if (!isRecord(post) || typeof post.uri !== "string" || !values.has(post.uri)) continue;
      const reposts = num(post.repostCount);
      const quotes = num(post.quoteCount);
      values.set(post.uri, {
        views: null,
        reach: null,
        likes: num(post.likeCount),
        comments: num(post.replyCount),
        shares: reposts === null && quotes === null ? null : (reposts ?? 0) + (quotes ?? 0),
        saves: num(post.bookmarkCount),
        watchTimeSec: null,
        avgWatchSec: null,
        raw: trimRaw({ likeCount: post.likeCount, repostCount: post.repostCount, replyCount: post.replyCount, quoteCount: post.quoteCount, bookmarkCount: post.bookmarkCount }),
      });
    }
    return { ok: true, values, unsupported: [] };
  },
};
