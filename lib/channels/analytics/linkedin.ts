import type { AnalyticsAdapter } from "@/lib/channels/analytics";

/**
 * LinkedIn post analytics need the Community Management API, a vetted product
 * this app does not have (docs/platforms/linkedin.md, Analytics), so LinkedIn
 * shows "Metrics not available" and is never asked.
 */
export const linkedinAnalytics: AnalyticsAdapter = {
  provider: "linkedin",
  metrics: false,
  imports: false,
  metricsScopes: [],
  primaryMetric: "views",
  batchSize: 25,
  async listMedia() {
    return { ok: true, items: [], next: null };
  },
  async fetchMetrics(_account, items) {
    return { ok: true, values: new Map(items.map((item) => [item.externalId, null])), unsupported: [] };
  },
};
