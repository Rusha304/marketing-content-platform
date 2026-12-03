import { MOCK_COUNTS, mockMedia, mockMetrics } from "@/lib/analytics/mock";
import type { Channel } from "@/lib/campaigns/model";
import type { AnalyticsAdapter, MetricValues } from "@/lib/channels/analytics";

const PAGE = 25;

/**
 * With CHANNELS_MOCK=1 every channel reads analytics from here: Instagram and
 * Facebook accounts list their seeded demo videos, every item gets metrics
 * from lib/analytics/mock.ts, and nothing reaches a network. LinkedIn stays
 * without metrics, as in real mode.
 */
export function mockAnalyticsAdapter(provider: Channel): AnalyticsAdapter {
  const imports = provider === "instagram" || provider === "facebook";
  return {
    provider,
    metrics: provider !== "linkedin",
    imports,
    metricsScopes: [],
    primaryMetric: provider === "bluesky" ? "engagements" : "views",
    batchSize: 25,
    async listMedia(account, cursor, context) {
      if (!imports) return { ok: true, items: [], next: null };
      // Newest first, as the platforms list them, and only what falls inside the window.
      const all = mockMedia({ id: account.id, provider: provider as keyof typeof MOCK_COUNTS }, context.connectedAt, context.timeZone)
        .reverse()
        .filter((item) => item.publishedAt >= context.since);
      const start = Math.max(0, Number(cursor ?? 0) || 0);
      const next = start + PAGE < all.length ? String(start + PAGE) : null;
      return { ok: true, items: all.slice(start, start + PAGE), next };
    },
    async fetchMetrics(_account, items, context) {
      const values = new Map<string, MetricValues | null>();
      for (const item of items) values.set(item.externalId, mockMetrics(provider, item, context.timeZone, context.now));
      return { ok: true, values, unsupported: [] };
    },
  };
}
