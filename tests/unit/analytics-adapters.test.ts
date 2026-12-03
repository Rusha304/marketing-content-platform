import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { classifyText } from "@/lib/analytics/classify";
import { MOCK_COUNTS, mockMedia, mockMetrics, mulberry32, seedFrom } from "@/lib/analytics/mock";
import type { SocialAccount } from "@/lib/channels/adapter";
import type { AnalyticsContext, MetricTarget } from "@/lib/channels/analytics";
import { blueskyAnalytics } from "@/lib/channels/analytics/bluesky";
import { mockAnalyticsAdapter } from "@/lib/channels/analytics/mock";
import { facebookAnalytics } from "@/lib/channels/analytics/facebook";
import { failureOf } from "@/lib/channels/analytics/graph";
import { FEED_METRICS, instagramAnalytics, REEL_METRICS } from "@/lib/channels/analytics/instagram";

const ACCOUNT: SocialAccount = {
  id: "00000000-0000-4000-8000-000000000001",
  provider: "instagram",
  externalId: "17841400000000001",
  displayName: "Bakery",
  handle: "bakery",
  meta: { igUserId: "17841400000000001", pageId: "1122334455" },
  tokens: { accessToken: "secret-token", refreshToken: null, expiresAt: null },
};

type Route = (url: URL) => { status?: number; body: unknown; headers?: Record<string, string> };

function http(route: Route) {
  const calls: URL[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    calls.push(url);
    const reply = route(url);
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: reply.headers });
  }) as typeof fetch;
  return { fetcher, calls };
}

const context = (fetcher: typeof fetch, unsupported: string[] = []): AnalyticsContext => ({
  fetch: fetcher,
  unsupported: new Set(unsupported),
  timeZone: "Asia/Seoul",
  connectedAt: new Date("2026-12-01T00:00:00Z"),
  now: new Date("2026-12-02T00:00:00Z"),
  since: new Date("2026-06-05T00:00:00Z"),
});

const reel: MetricTarget = { externalId: "18000000000000001", mediaKind: "reel", publishedAt: new Date("2026-11-01T10:00:00Z"), durationSec: 20, contentType: null, language: null };
const feedVideo: MetricTarget = { ...reel, externalId: "18000000000000002", mediaKind: "video" };

const insights = (values: Record<string, unknown>) => ({
  data: Object.entries(values).map(([name, value]) => ({ name, period: "lifetime", values: [{ value }], id: `x/insights/${name}/lifetime` })),
});
const graphError = (code: number, subcode?: number, type = "OAuthException") => ({ error: { message: "x", type, code, error_subcode: subcode } });

describe("the Instagram analytics adapter", () => {
  it("lists only videos, tells Reels from feed videos, and never trusts a numeric id as a double", async () => {
    const text = `{"data":[{"id":"18000000000000001","media_type":"VIDEO","media_product_type":"REELS","caption":"POV lol","permalink":"https://www.instagram.com/reel/abc/","timestamp":"2026-11-01T10:00:00+0000"},{"id":"18000000000000002","media_type":"IMAGE","timestamp":"2026-11-02T10:00:00+0000"},{"id":18000000000000003,"media_type":"VIDEO","media_product_type":"FEED","timestamp":"2026-11-03T10:00:00+0000","permalink":"javascript:alert(1)"}],"paging":{"cursors":{"after":"QVFI"},"next":"https://graph.instagram.com/next"}}`;
    const { fetcher, calls } = http(() => ({ body: JSON.parse(text) }));
    const fixed = (async (input: string | URL | Request) => {
      await fetcher(input);
      return new Response(text, { status: 200 });
    }) as typeof fetch;
    const result = await instagramAnalytics.listMedia(ACCOUNT, null, context(fixed));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items.map((item) => [item.externalId, item.mediaKind, item.permalink])).toEqual([
      ["18000000000000001", "reel", "https://www.instagram.com/reel/abc/"],
      ["18000000000000003", "video", null],
    ]);
    expect(result.items[0]!.publishedAt.toISOString()).toBe("2026-11-01T10:00:00.000Z");
    expect(JSON.parse(result.next!)).toEqual({ after: "QVFI", basic: false });
    expect(calls[0]!.pathname).toBe("/v27.0/17841400000000001/media");
  });

  it("drops caption and product type when Instagram Login refuses them", async () => {
    const { fetcher, calls } = http((url) =>
      url.searchParams.get("fields")!.includes("caption")
        ? { status: 400, body: graphError(100) }
        : { body: { data: [{ id: "1", media_type: "VIDEO", timestamp: "2026-11-01T10:00:00+0000" }] } },
    );
    const result = await instagramAnalytics.listMedia(ACCOUNT, null, context(fetcher));
    expect(result).toMatchObject({ ok: true, items: [{ externalId: "1", mediaKind: "video", caption: "" }], next: null });
    expect(calls).toHaveLength(2);
  });

  it("asks Reels and feed media for their own current metrics, and never for removed ones", async () => {
    const { fetcher, calls } = http(() => ({ body: insights({ views: 1200, reach: 900, likes: 80, saved: 12, ig_reels_avg_watch_time: 8400, ig_reels_video_view_total_time: 10_080_000 }) }));
    const result = await instagramAnalytics.fetchMetrics(ACCOUNT, [reel, feedVideo], context(fetcher));
    expect(calls.map((url) => url.searchParams.get("metric"))).toEqual([REEL_METRICS.join(","), FEED_METRICS.join(",")]);
    for (const url of calls) {
      for (const removed of ["plays", "video_views", "impressions", "clips_replays_count", "ig_reels_aggregated_all_plays_count"]) {
        expect(url.searchParams.get("metric")!.split(",")).not.toContain(removed);
      }
    }
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.values.get(reel.externalId)).toMatchObject({ views: 1200, reach: 900, likes: 80, saves: 12, avgWatchSec: 8.4, watchTimeSec: 10080, comments: null });
  });

  it("finds a metric the account does not support (error 100), drops it, and asks again", async () => {
    const { fetcher, calls } = http((url) => {
      const metrics = url.searchParams.get("metric")!.split(",");
      if (metrics.includes("ig_reels_video_view_total_time")) return { status: 400, body: graphError(100) };
      return { body: insights(Object.fromEntries(metrics.map((metric) => [metric, 5]))) };
    });
    const result = await instagramAnalytics.fetchMetrics(ACCOUNT, [reel], context(fetcher));
    expect(result).toMatchObject({ ok: true, unsupported: ["reel:ig_reels_video_view_total_time"] });
    if (!result.ok) return;
    expect(result.values.get(reel.externalId)).toMatchObject({ views: 5, watchTimeSec: null });
    // The whole set, each metric alone, then the set without the refused one.
    expect(calls).toHaveLength(1 + REEL_METRICS.length + 1);
  });

  it("leaves a known unsupported metric out from the start", async () => {
    const { fetcher, calls } = http(() => ({ body: insights({ views: 1 }) }));
    await instagramAnalytics.fetchMetrics(ACCOUNT, [reel], context(fetcher, ["reel:ig_reels_avg_watch_time"]));
    expect(calls[0]!.searchParams.get("metric")).not.toContain("ig_reels_avg_watch_time");
  });

  it("stores an empty answer (data still coming) as null, not zero", async () => {
    const { fetcher } = http(() => ({ body: { data: [] } }));
    const result = await instagramAnalytics.fetchMetrics(ACCOUNT, [reel], context(fetcher));
    expect(result.ok && result.values.get(reel.externalId)).toBeNull();
  });

  it.each([
    [4, undefined, "rate_limited"],
    [17, undefined, "rate_limited"],
    [32, undefined, "rate_limited"],
    [613, undefined, "rate_limited"],
    [80002, undefined, "rate_limited"],
    [190, 463, "auth"],
    [190, undefined, "auth"],
    [10, undefined, "scopes"],
    [200, undefined, "scopes"],
  ] as const)("reads Graph error %s/%s as %s", async (code, subcode, expected) => {
    const { fetcher } = http(() => ({ status: 400, body: graphError(code, subcode) }));
    const result = await instagramAnalytics.fetchMetrics(ACCOUNT, [reel], context(fetcher));
    expect(result).toMatchObject({ ok: false, code: expected });
  });

  it("waits as long as the business use case header says", () => {
    const failure = failureOf(
      { kind: "http", status: 400, error: { code: 80002, subcode: null, type: null }, retryAfterSec: 1200 },
      "Instagram",
    );
    expect(failure).toMatchObject({ code: "rate_limited", retryAfterSec: 1200 });
  });

  it("keeps what it read before a rate limit stopped the batch", async () => {
    let call = 0;
    const { fetcher } = http(() => (++call === 1 ? { body: insights({ views: 7 }) } : { status: 400, body: graphError(4) }));
    const result = await instagramAnalytics.fetchMetrics(ACCOUNT, [reel, feedVideo], context(fetcher));
    expect(result).toMatchObject({ ok: true, stopped: { code: "rate_limited" } });
    if (result.ok) expect(result.values.get(reel.externalId)).toMatchObject({ views: 7 });
  });

  it("never puts the token in a failure message", async () => {
    const thrower = (async () => {
      throw new Error("connect ECONNREFUSED https://graph.instagram.com/?access_token=secret-token");
    }) as typeof fetch;
    const result = await instagramAnalytics.fetchMetrics(ACCOUNT, [reel], context(thrower));
    expect(JSON.stringify(result)).not.toContain("secret-token");
  });
});

describe("the Facebook analytics adapter", () => {
  it("lists Reels first, then other videos, with lengths and full links", async () => {
    const { fetcher } = http((url) =>
      url.pathname.endsWith("/video_reels")
        ? { body: { data: [{ id: "901", description: "Us when lol", created_time: "2026-11-05T09:00:00+0000", permalink_url: "/reel/901/", length: 21.5 }] } }
        : { body: { data: [{ id: "902", description: "How to", created_time: "2026-11-06T09:00:00+0000", permalink_url: "/1122334455/videos/902/", length: 95 }] } },
    );
    const first = await facebookAnalytics.listMedia(ACCOUNT, null, context(fetcher));
    expect(first).toMatchObject({ ok: true, items: [{ externalId: "901", mediaKind: "reel", durationSec: 21.5, permalink: "https://www.facebook.com/reel/901/" }] });
    if (!first.ok) return;
    const second = await facebookAnalytics.listMedia(ACCOUNT, first.next, context(fetcher));
    expect(second).toMatchObject({ ok: true, items: [{ externalId: "902", mediaKind: "video" }], next: null });
  });

  it("reads Reels plays, video views and post views with current metric names", async () => {
    const { fetcher, calls } = http((url) => {
      if (url.pathname.endsWith("/video_insights") && url.searchParams.get("metric")!.includes("blue_reels_play_count")) {
        return { body: insights({ blue_reels_play_count: 3000, post_video_avg_time_watched: 9100, post_video_view_time: 27_300_000, post_video_likes_by_reaction_type: { REACTION_LIKE: 40, REACTION_LOVE: 5 }, post_video_social_actions: { SHARE: 9, COMMENT: 4 } }) };
      }
      if (url.pathname.endsWith("/video_insights")) return { body: insights({ total_video_views: 800, total_video_avg_time_watched: 30_000 }) };
      if (url.pathname.endsWith("/insights")) return { body: insights({ post_media_view: 450, post_reactions_by_type_total: { like: 12, love: 3 } }) };
      return { body: { shares: { count: 2 }, comments: { summary: { total_count: 6 } } } };
    });
    const post: MetricTarget = { ...reel, externalId: "1122334455_777", mediaKind: "image" };
    const result = await facebookAnalytics.fetchMetrics(ACCOUNT, [reel, feedVideo, post], context(fetcher));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.values.get(reel.externalId)).toMatchObject({ views: 3000, likes: 45, shares: 9, comments: 4, avgWatchSec: 9.1, watchTimeSec: 27300 });
    expect(result.values.get(feedVideo.externalId)).toMatchObject({ views: 800, avgWatchSec: 30 });
    expect(result.values.get(post.externalId)).toMatchObject({ views: 450, likes: 15, shares: 2, comments: 6 });
    const asked = calls.map((url) => url.searchParams.get("metric") ?? "").join(",");
    for (const removed of ["post_impressions", "post_impressions_unique", "total_video_impressions", "total_video_views_unique"]) {
      expect(asked.split(",")).not.toContain(removed);
    }
  });

  it("reports an expired Page token", async () => {
    const { fetcher } = http(() => ({ status: 400, body: graphError(190, 460) }));
    expect(await facebookAnalytics.fetchMetrics(ACCOUNT, [reel], context(fetcher))).toMatchObject({ ok: false, code: "auth" });
  });
});

describe("the Bluesky analytics adapter", () => {
  it("reads at most 25 posts a call and counts reposts with quotes as shares", async () => {
    const uri = (n: number) => `at://did:plc:abc/app.bsky.feed.post/${n}`;
    const targets = Array.from({ length: 30 }, (_, n): MetricTarget => ({ ...reel, externalId: uri(n), mediaKind: "image" }));
    const { fetcher, calls } = http(() => ({ body: { posts: [{ uri: uri(1), likeCount: 4, repostCount: 2, quoteCount: 1, replyCount: 3, bookmarkCount: 0 }] } }));
    const result = await blueskyAnalytics.fetchMetrics(ACCOUNT, targets, context(fetcher));
    expect(calls[0]!.searchParams.getAll("uris")).toHaveLength(25);
    expect(calls[0]!.host).toBe("public.api.bsky.app");
    expect(result.ok && result.values.get(uri(1))).toMatchObject({ views: null, likes: 4, shares: 3, comments: 3, saves: 0 });
    expect(result.ok && result.values.get(uri(2))).toBeNull();
  });
});

describe("the mock data", () => {
  const ig = { id: "11111111-1111-4111-8111-111111111111", provider: "instagram" as const };
  const fb = { id: "22222222-2222-4222-8222-222222222222", provider: "facebook" as const };
  const connected = new Date("2026-12-01T03:00:00Z");

  it("has 36 Instagram and 24 Facebook videos over the 180 days before connecting", () => {
    for (const [account, count] of [[ig, MOCK_COUNTS.instagram], [fb, MOCK_COUNTS.facebook]] as const) {
      const media = mockMedia(account, connected, "Asia/Seoul");
      expect(media).toHaveLength(count);
      const ages = media.map((item) => (connected.getTime() - item.publishedAt.getTime()) / 86_400_000);
      expect(Math.min(...ages)).toBeGreaterThan(0);
      expect(Math.max(...ages)).toBeLessThanOrEqual(180);
      expect(new Set(media.map((item) => item.externalId)).size).toBe(count);
    }
  });

  it("is the same every time (determinism hash)", () => {
    const media = [...mockMedia(ig, connected, "Asia/Seoul"), ...mockMedia(fb, connected, "Asia/Seoul")];
    const at = new Date("2027-01-15T00:00:00Z");
    const all = media.map((item) => ({
      ...item,
      metrics: mockMetrics(item.externalId.includes("instagram") ? "instagram" : "facebook", { ...item, contentType: item.contentType!, language: item.language! }, "Asia/Seoul", at),
    }));
    const hash = createHash("sha256").update(JSON.stringify(all)).digest("hex").slice(0, 16);
    expect(hash).toMatchInlineSnapshot(`"a67dfa72e98c48a3"`);
  });

  it("writes captions the classifier reads as the type they were written as", () => {
    for (const account of [ig, fb]) {
      for (const item of mockMedia(account, connected, "Asia/Seoul")) {
        expect([item.caption, classifyText(item.caption, item.language).type]).toEqual([item.caption, item.contentType]);
      }
    }
  });

  it("reports nothing in the first hours, then settles, as a pure function of age", () => {
    const [item] = mockMedia(ig, connected, "Asia/Seoul");
    const target = { ...item!, contentType: item!.contentType!, language: item!.language! };
    const at = (days: number) => new Date(item!.publishedAt.getTime() + days * 86_400_000);
    expect(mockMetrics("instagram", target, "Asia/Seoul", at(0.01))).toBeNull();
    const day14 = mockMetrics("instagram", target, "Asia/Seoul", at(14))!.views!;
    const day60 = mockMetrics("instagram", target, "Asia/Seoul", at(60))!.views!;
    expect(day60 / day14).toBeLessThan(1.01);
    expect(mockMetrics("instagram", target, "Asia/Seoul", at(14))).toEqual(mockMetrics("instagram", target, "Asia/Seoul", at(14)));
  });

  it("uses a seeded generator", () => {
    const a = mulberry32(seedFrom("x"));
    const b = mulberry32(seedFrom("x"));
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe("what the M16 review found", () => {
  it("does not turn a metric off for the account when one media refuses them all", async () => {
    let call = 0;
    const { fetcher } = http((url) => {
      call++;
      // The first media has no insights at all; the second answers normally.
      if (url.pathname.includes("18000000000000001")) return { status: 400, body: graphError(100) };
      return { body: insights({ views: 9 }) };
    });
    const result = await instagramAnalytics.fetchMetrics(ACCOUNT, [reel, { ...reel, externalId: "18000000000000009" }], context(fetcher));
    expect(result).toMatchObject({ ok: true, unsupported: [] });
    if (!result.ok) return;
    expect(result.values.get(reel.externalId)).toBeNull();
    expect(result.values.get("18000000000000009")).toMatchObject({ views: 9 });
    expect(call).toBeGreaterThan(2);
  });

  it("moves from Facebook Reels to other videos once Reels pass the import window", async () => {
    const { fetcher } = http((url) =>
      url.pathname.endsWith("/video_reels")
        ? { body: { data: [{ id: "901", created_time: "2025-01-05T09:00:00+0000" }], paging: { cursors: { after: "R2" }, next: "https://graph.facebook.com/next" } } }
        : { body: { data: [] } },
    );
    const result = await facebookAnalytics.listMedia(ACCOUNT, null, context(fetcher));
    expect(result.ok && JSON.parse(result.next!)).toEqual({ edge: "videos", after: null, basic: false });
  });

  it("stops reading Instagram media once a page passes the import window", async () => {
    const { fetcher } = http(() => ({
      body: { data: [{ id: "1", media_type: "VIDEO", timestamp: "2025-01-01T00:00:00+0000" }], paging: { cursors: { after: "A" }, next: "https://graph.instagram.com/next" } },
    }));
    const result = await instagramAnalytics.listMedia(ACCOUNT, null, context(fetcher));
    expect(result).toMatchObject({ ok: true, next: null });
  });

  it("lists mock media newest first, inside the window, however long after connecting it syncs", async () => {
    const adapter = mockAnalyticsAdapter("instagram");
    const later = { ...context(fetch), connectedAt: new Date("2026-11-01T00:00:00Z"), now: new Date("2026-12-02T00:00:00Z"), since: new Date("2026-06-05T00:00:00Z") };
    const pages: ImportedMediaList = [];
    let cursor: string | null = null;
    do {
      const page = await adapter.listMedia({ ...ACCOUNT, id: "11111111-1111-4111-8111-111111111111" }, cursor, later);
      if (!page.ok) throw new Error("mock failed");
      pages.push(...page.items);
      cursor = page.next;
    } while (cursor);
    const times = pages.map((item) => item.publishedAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(pages.every((item) => item.publishedAt >= later.since)).toBe(true);
    expect(pages.length).toBeGreaterThan(25);
  });
});

type ImportedMediaList = import("@/lib/channels/analytics").ImportedMedia[];
