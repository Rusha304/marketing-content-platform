import type { AnalyticsFailure } from "@/lib/channels/analytics";

/**
 * Read-only Graph API calls for analytics (Instagram and Facebook), checked
 * against Meta's documentation on 2 December 2026 (docs/platforms). A call
 * never throws and never passes on fetch error text: the URL carries the token.
 */

const TIMEOUT_MS = 15_000;

/** Insights permissions, asked for only when an owner turns analytics on. */
export const INSTAGRAM_ANALYTICS_SCOPES = ["instagram_business_basic", "instagram_business_manage_insights"];
export const FACEBOOK_ANALYTICS_SCOPES = ["pages_read_engagement", "read_insights"];

export interface GraphError {
  code: number | null;
  subcode: number | null;
  type: string | null;
}

export type GraphReply =
  | { kind: "ok"; text: string; body: Record<string, unknown> }
  | { kind: "http"; status: number; error: GraphError | null; retryAfterSec: number | null }
  | { kind: "network"; timeout: boolean }
  | { kind: "garbled" };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function graphError(body: unknown): GraphError | null {
  if (!isRecord(body) || !isRecord(body.error)) return null;
  const { code, error_subcode: subcode, type } = body.error;
  return {
    code: typeof code === "number" ? code : null,
    subcode: typeof subcode === "number" ? subcode : null,
    type: typeof type === "string" ? type : null,
  };
}

/**
 * Minutes until access returns, from the Business Use Case usage header
 * (`estimated_time_to_regain_access`), when Meta sends it.
 */
function regainSeconds(headers: Headers): number | null {
  const header = headers.get("x-business-use-case-usage");
  if (!header) return null;
  try {
    const usage = JSON.parse(header) as Record<string, { estimated_time_to_regain_access?: number }[]>;
    const minutes = Object.values(usage)
      .flat()
      .map((entry) => Number(entry?.estimated_time_to_regain_access ?? 0))
      .filter((value) => Number.isFinite(value) && value > 0);
    return minutes.length ? Math.min(Math.max(...minutes) * 60, 24 * 3600) : null;
  } catch {
    return null;
  }
}

export async function graphGet(http: typeof fetch, url: string): Promise<GraphReply> {
  let response: Response;
  let text: string;
  try {
    response = await http(url, { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
    text = await response.text();
  } catch (error) {
    const name = typeof error === "object" && error !== null && "name" in error ? error.name : null;
    return { kind: "network", timeout: name === "TimeoutError" || name === "AbortError" };
  }
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) return { kind: "http", status: response.status, error: graphError(body), retryAfterSec: regainSeconds(response.headers) };
  return isRecord(body) ? { kind: "ok", text, body } : { kind: "garbled" };
}

/** Throttling codes: app (4), user (17), page (32), custom (613), and the per-platform BUC limits (80001, 80002). */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80001, 80002]);

/** Error code 100 is how Graph refuses a parameter, including a metric it does not offer for this media. */
export const isInvalidParameter = (reply: GraphReply) => reply.kind === "http" && reply.error?.code === 100;

export function failureOf(reply: Exclude<GraphReply, { kind: "ok" }>, platform: string): AnalyticsFailure {
  if (reply.kind === "network") {
    return { ok: false, code: "network", message: reply.timeout ? `${platform} did not answer in time.` : `Could not reach ${platform}.` };
  }
  if (reply.kind === "garbled") return { ok: false, code: "server", message: `${platform} sent an answer that could not be read.` };
  const code = reply.error?.code ?? null;
  const subcode = reply.error?.subcode ?? null;
  if (code !== null && RATE_LIMIT_CODES.has(code)) {
    return { ok: false, code: "rate_limited", retryAfterSec: reply.retryAfterSec ?? 3600, message: `${platform} is limiting requests right now.` };
  }
  if (code === 190 || code === 102 || subcode === 460 || subcode === 463 || subcode === 467) {
    return { ok: false, code: "auth", message: `The ${platform} connection has expired or was revoked.` };
  }
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) {
    return { ok: false, code: "scopes", message: `${platform} did not allow reading insights. Reconnect the account and allow it.` };
  }
  if (reply.status === 429) return { ok: false, code: "rate_limited", retryAfterSec: reply.retryAfterSec ?? 3600, message: `${platform} is limiting requests right now.` };
  if (reply.status >= 500 || code === 1 || code === 2) return { ok: false, code: "server", message: `${platform} had a problem on its side.` };
  if (reply.status === 401 || reply.status === 403) return { ok: false, code: "auth", message: `The ${platform} connection has expired or was revoked.` };
  return { ok: false, code: "invalid", message: `${platform} refused the request${code !== null ? ` (error ${code})` : ""}.` };
}

/** A Graph id field as text. Long numeric ids are read from the raw answer, not a double. */
export function idOf(text: string, record: Record<string, unknown>, key = "id"): string | null {
  const value = record[key];
  if (typeof value === "string" && /^[A-Za-z0-9_]+$/.test(value)) return value;
  if (typeof value !== "number") return null;
  const raw = new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(text)?.[1];
  if (raw) return raw;
  return Number.isSafeInteger(value) ? String(value) : null;
}

/** The value of one insights entry: `values[0].value` or `total_value.value`; null when absent. */
export function insightValue(entry: Record<string, unknown>): unknown {
  if (Array.isArray(entry.values) && isRecord(entry.values[0]) && "value" in entry.values[0]) return entry.values[0].value;
  if (isRecord(entry.total_value) && "value" in entry.total_value) return entry.total_value.value;
  return null;
}

/** Insights as name → value. An empty data array means "no data yet", which is not 0. */
export function insightsOf(body: Record<string, unknown>): Map<string, unknown> | null {
  if (!Array.isArray(body.data) || body.data.length === 0) return null;
  const found = new Map<string, unknown>();
  for (const entry of body.data) {
    if (isRecord(entry) && typeof entry.name === "string") found.set(entry.name, insightValue(entry));
  }
  return found.size ? found : null;
}

export const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** The sum of a breakdown such as reactions by type ({"like": 4, "love": 1}). */
export function total(value: unknown): number | null {
  if (typeof value === "number") return num(value);
  if (!isRecord(value)) return null;
  const parts = Object.values(value).map(num).filter((part): part is number => part !== null);
  return parts.length ? parts.reduce((sum, part) => sum + part, 0) : null;
}

/** Only http(s) links are kept from a platform's answer. */
export const safeLink = (value: unknown): string | null =>
  typeof value === "string" && /^https?:\/\//.test(value) && value.length <= 2048 ? value : null;
