import type { SocialAccount } from "@/lib/channels/adapter";
import type { Channel } from "@/lib/campaigns/model";
import type { ContentType } from "@/lib/analytics/taxonomy";

/**
 * Reading results back from a platform, kept apart from publishing
 * (lib/channels/adapter.ts). An adapter lists an account's own videos (for
 * import) and reads metrics for items the app already knows. Every network
 * failure comes back as a value, never as thrown text, because Graph URLs
 * carry the token.
 */

export type MediaKind = "reel" | "video" | "image" | "carousel" | "text";

export const METRIC_NAMES = ["views", "reach", "likes", "comments", "shares", "saves", "watchTimeSec", "avgWatchSec"] as const;
export type MetricName = (typeof METRIC_NAMES)[number];

/** A metric the platform did not report is null, never 0: "no data" is not "nobody". */
export type MetricValues = Record<MetricName, number | null> & {
  /** The platform's own answer, trimmed, kept for when metric names change again. */
  raw: Record<string, unknown>;
};

export interface ImportedMedia {
  externalId: string;
  mediaKind: MediaKind;
  /** Written by someone else: shown as text and passed to models only as data. */
  caption: string;
  permalink: string | null;
  publishedAt: Date;
  durationSec: number | null;
  /** Known only to the mock generator; the classifier labels real imports. */
  contentType?: ContentType;
  language?: string;
}

/** What the app knows about an item whose metrics it asks for. */
export interface MetricTarget {
  externalId: string;
  mediaKind: MediaKind;
  publishedAt: Date;
  durationSec: number | null;
  contentType: ContentType | null;
  language: string | null;
}

export interface AnalyticsFailure {
  ok: false;
  /**
   * auth: the token no longer works; scopes: a permission is missing; rate_limited
   * and server: try later; invalid: the platform refused the request as asked.
   */
  code: "auth" | "scopes" | "rate_limited" | "server" | "network" | "invalid";
  retryAfterSec?: number;
  message: string;
}

export type ListResult = { ok: true; items: ImportedMedia[]; next: string | null } | AnalyticsFailure;

export type MetricsResult =
  | {
      ok: true;
      /** By external id; null when the platform had nothing yet (data can lag up to 48 hours). */
      values: Map<string, MetricValues | null>;
      /** Metric names this account turned out not to support, to leave out from now on. */
      unsupported: string[];
      /** Set when the platform stopped the batch part-way (a rate limit, say): `values` holds what came before. */
      stopped?: AnalyticsFailure;
    }
  | AnalyticsFailure;

export interface AnalyticsContext {
  fetch: typeof fetch;
  /** Platform metric names known not to work for this account. */
  unsupported: ReadonlySet<string>;
  /** The workspace's zone, which the mock uses for posting hours. */
  timeZone: string;
  /** When the account was connected: the mock's videos are dated before it. */
  connectedAt: Date;
  now: Date;
  /** The import window's start: a listing stops paging once it reaches older media. */
  since: Date;
}

export interface AnalyticsAdapter {
  provider: Channel;
  /** False where the platform offers no metrics an app like this may read (LinkedIn). */
  metrics: boolean;
  /** Whether the account's own videos can be imported. */
  imports: boolean;
  /** Permissions metrics need; an account without them is asked to reconnect. */
  metricsScopes: string[];
  /** Views where the platform counts them, engagements where it does not (Bluesky). */
  primaryMetric: "views" | "engagements";
  /** Most items one fetchMetrics call takes. */
  batchSize: number;
  listMedia(account: SocialAccount, cursor: string | null, context: AnalyticsContext): Promise<ListResult>;
  fetchMetrics(account: SocialAccount, items: MetricTarget[], context: AnalyticsContext): Promise<MetricsResult>;
}

export const noMetrics = (): MetricValues => ({
  views: null,
  reach: null,
  likes: null,
  comments: null,
  shares: null,
  saves: null,
  watchTimeSec: null,
  avgWatchSec: null,
  raw: {},
});

/** Keeps a raw answer under `max` bytes of JSON, dropping keys from the end. */
export function trimRaw(raw: Record<string, unknown>, max = 3800): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const next = { ...out, [key]: value };
    if (JSON.stringify(next).length > max) break;
    out[key] = value;
  }
  return out;
}

/** Interactions: likes, comments, shares and saves that were reported. */
export function engagementsOf(values: Pick<MetricValues, "likes" | "comments" | "shares" | "saves">): number | null {
  const parts = [values.likes, values.comments, values.shares, values.saves].filter((value): value is number => value !== null);
  return parts.length ? parts.reduce((sum, value) => sum + value, 0) : null;
}

/** Whether every scope metrics need was granted. */
export function hasScopes(granted: readonly string[], needed: readonly string[]): boolean {
  return needed.every((scope) => granted.includes(scope));
}
