import "server-only";
import type { Channel } from "@/lib/campaigns/model";
import type { AnalyticsAdapter } from "@/lib/channels/analytics";
import { blueskyAnalytics } from "@/lib/channels/analytics/bluesky";
import { facebookAnalytics } from "@/lib/channels/analytics/facebook";
import { instagramAnalytics } from "@/lib/channels/analytics/instagram";
import { linkedinAnalytics } from "@/lib/channels/analytics/linkedin";
import { mockAnalyticsAdapter } from "@/lib/channels/analytics/mock";
import { env } from "@/lib/env";

const REAL: Record<Channel, AnalyticsAdapter> = {
  bluesky: blueskyAnalytics,
  linkedin: linkedinAnalytics,
  instagram: instagramAnalytics,
  facebook: facebookAnalytics,
};

/** The analytics adapter for a channel: the mock one when CHANNELS_MOCK=1, so nothing reaches a network. */
export function analyticsAdapterFor(provider: Channel, overrides?: Partial<Record<Channel, AnalyticsAdapter>>): AnalyticsAdapter {
  return overrides?.[provider] ?? (env().CHANNELS_MOCK ? mockAnalyticsAdapter(provider) : REAL[provider]);
}

/** Whether a connected account is one of the mock ones (connected in mock mode, with made-up tokens). */
export function isMockAccount(account: { meta: unknown }): boolean {
  return typeof account.meta === "object" && account.meta !== null && (account.meta as { mock?: unknown }).mock === true;
}

/**
 * The analytics adapter for one connected account, chosen by the account:
 * a mock account always reads the mock generator, and a real account is
 * never read by a server in mock mode (null), so made-up numbers can never
 * land on a real post.
 */
export function analyticsAdapterForAccount(
  account: { provider: Channel; meta: unknown },
  overrides?: Partial<Record<Channel, AnalyticsAdapter>>,
): AnalyticsAdapter | null {
  if (overrides?.[account.provider]) return overrides[account.provider]!;
  if (isMockAccount(account)) return mockAnalyticsAdapter(account.provider);
  return env().CHANNELS_MOCK ? null : REAL[account.provider];
}

/** Metadata only (no network), safe for pages: whether a channel has metrics, and what it needs. */
export function analyticsInfo(provider: Channel): Pick<AnalyticsAdapter, "metrics" | "imports" | "metricsScopes" | "primaryMetric"> {
  const adapter = analyticsAdapterFor(provider);
  return { metrics: adapter.metrics, imports: adapter.imports, metricsScopes: adapter.metricsScopes, primaryMetric: adapter.primaryMetric };
}
