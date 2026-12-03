import { z } from "zod";
import { classifyBatch, CLASSIFY_BATCH } from "@/lib/analytics/classify-ai";
import { classifyText, detectLanguage } from "@/lib/analytics/classify";
import type { RouterDeps } from "@/lib/ai/router";
import type { Channel } from "@/lib/campaigns/model";
import { ReconnectError, type SocialAccount } from "@/lib/channels/adapter";
import {
  hasScopes,
  type AnalyticsAdapter,
  type AnalyticsContext,
  type AnalyticsFailure,
  type ImportedMedia,
  type MetricTarget,
  type MetricValues,
} from "@/lib/channels/analytics";
import { analyticsAdapterForAccount, isMockAccount } from "@/lib/channels/analytics/registry";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { RetryLaterError } from "@/lib/jobs/errors";
import { accountFrom } from "@/lib/jobs/handlers/publish";
import type { JobContext } from "@/lib/jobs/runner";
import { publicFetch } from "@/lib/security/ssrf";

/**
 * Analytics jobs. Payloads name the account and item as `account` and `item`
 * (never source_id, campaign_id or post_id), so a failed sync never marks a
 * post or campaign. Each step reads one page or one batch, well under a
 * minute, and queues the next with its cursor.
 */

type AccountRow = Database["public"]["Tables"]["social_accounts"]["Row"];
type ItemRow = Database["public"]["Tables"]["content_items"]["Row"];
type SyncStatus = Database["public"]["Enums"]["sync_status"];

/** Imports go back this far. */
const IMPORT_DAYS = 180;
/** Pages read per import, as a bound on a runaway cursor. */
const MAX_PAGES = 20;
const DAY_MS = 86_400_000;

const MediaPayload = z.object({ account: z.uuid(), cursor: z.string().max(1500).nullish(), page: z.number().int().min(0).max(MAX_PAGES).optional() });
const MetricsPayload = z.object({ account: z.uuid(), item: z.uuid().optional(), after: z.uuid().optional() });

interface AnalyticsDeps {
  adapters?: Partial<Record<Channel, AnalyticsAdapter>>;
  fetch?: typeof fetch;
  now?: () => Date;
  router?: Omit<RouterDeps, "db">;
}
let testDeps: AnalyticsDeps = {};
/** Tests swap in their own adapters, network, clock and models. */
export function setAnalyticsDepsForTests(deps: AnalyticsDeps) {
  testDeps = deps;
}
const now = () => testDeps.now?.() ?? new Date();

async function loadAccount(db: ServiceClient, workspaceId: string, id: string): Promise<{ row: AccountRow; timeZone: string } | null> {
  const { data, error } = await db.from("social_accounts").select("*").eq("id", id).eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error(`Could not load the account: ${error.message}`);
  if (!data || data.status !== "active") return null;
  const workspace = await db.from("workspaces").select("timezone").eq("id", workspaceId).single();
  if (workspace.error) throw new Error(`Could not load the workspace: ${workspace.error.message}`);
  return { row: data, timeZone: workspace.data.timezone };
}

async function setSync(db: ServiceClient, row: AccountRow, values: Partial<Database["public"]["Tables"]["analytics_syncs"]["Insert"]> & { status: SyncStatus }) {
  const { error } = await db
    .from("analytics_syncs")
    .upsert({ social_account_id: row.id, workspace_id: row.workspace_id, updated_at: now().toISOString(), ...values }, { onConflict: "social_account_id" });
  if (error) throw new Error(`Could not record the sync: ${error.message}`);
}

async function enqueue(db: ServiceClient, workspaceId: string, job: Database["public"]["Enums"]["job_type"], payload: NonNullable<Json>, key: string) {
  const { error } = await db.rpc("enqueue_job", { ws: workspaceId, job, job_payload: payload, key });
  if (error) throw new Error(`Could not queue ${job}: ${error.message}`);
}

/** Whether the account can be read at all; records why not when it cannot. */
async function readable(db: ServiceClient, row: AccountRow, adapter: AnalyticsAdapter): Promise<SocialAccount | null> {
  if (!adapter.metrics) {
    await setSync(db, row, { status: "unsupported", error_code: null, last_error: null });
    return null;
  }
  // Mock accounts have every permission; real ones need the insights scopes.
  if (!isMockAccount(row) && !hasScopes(row.scopes, adapter.metricsScopes)) {
    await setSync(db, row, { status: "needs_scopes", error_code: "scopes", last_error: null });
    return null;
  }
  try {
    return accountFrom(row);
  } catch (error) {
    if (error instanceof ReconnectError) {
      await setSync(db, row, { status: "failed", error_code: "auth", last_error: error.message.slice(0, 500) });
      return null;
    }
    throw error;
  }
}

function contextFor(row: AccountRow, timeZone: string, unsupported: string[]): AnalyticsContext {
  return {
    // Bluesky is read through the fetch that only reaches public addresses.
    fetch: testDeps.fetch ?? (row.provider === "bluesky" ? publicFetch : fetch),
    unsupported: new Set(unsupported),
    timeZone,
    connectedAt: new Date(row.created_at),
    now: now(),
    since: new Date(now().getTime() - IMPORT_DAYS * DAY_MS),
  };
}

/** Records a failure; a wait the platform asked for becomes a later retry, anything else ends this run. */
async function fail(db: ServiceClient, row: AccountRow, failure: AnalyticsFailure): Promise<void> {
  const status: SyncStatus = failure.code === "scopes" ? "needs_scopes" : "failed";
  await setSync(db, row, { status, error_code: failure.code, last_error: failure.message.slice(0, 500) });
  if (failure.code === "rate_limited" || failure.code === "server" || failure.code === "network") {
    throw new RetryLaterError(failure.message, failure.retryAfterSec ?? (failure.code === "rate_limited" ? 3600 : 900));
  }
}

function importRow(row: AccountRow, media: ImportedMedia) {
  const language = media.language ?? detectLanguage(media.caption);
  const label = media.caption.trim() ? classifyText(media.caption, language) : null;
  return {
    workspace_id: row.workspace_id,
    origin: "imported" as const,
    social_account_id: row.id,
    provider: row.provider,
    external_id: media.externalId.slice(0, 300),
    media_kind: media.mediaKind,
    caption: media.caption.slice(0, 5000),
    permalink: media.permalink && /^https?:\/\//.test(media.permalink) ? media.permalink.slice(0, 2048) : null,
    published_at: media.publishedAt.toISOString(),
    duration_sec: media.durationSec,
    language,
    language_source: language ? ("classifier" as const) : null,
    content_type: label?.type ?? null,
    content_type_source: label ? ("classifier" as const) : null,
    content_type_confidence: label?.confidence ?? null,
  };
}

/**
 * One page of an account's videos. New ones are added (an existing row,
 * the app's own post above all, is never changed by an import); then the
 * next page is queued, or, at the end, a metrics pass and classification.
 */
export async function syncAccountMedia({ db, job }: JobContext) {
  const payload = MediaPayload.parse(job.payload);
  const loaded = await loadAccount(db, job.workspace_id, payload.account);
  if (!loaded) return;
  const { row, timeZone } = loaded;
  const adapter = analyticsAdapterForAccount(row, testDeps.adapters);
  // A real account, and this server in mock mode: left alone.
  if (!adapter) return;
  const account = await readable(db, row, adapter);
  if (!account) return;
  const sync = await db.from("analytics_syncs").select("unsupported_metrics").eq("social_account_id", row.id).maybeSingle();
  const context = contextFor(row, timeZone, sync.data?.unsupported_metrics ?? []);

  let more = false;
  if (adapter.imports) {
    await setSync(db, row, { status: "running", cursor: { page: payload.page ?? 0 } });
    const result = await adapter.listMedia(account, payload.cursor ?? null, context);
    if (!result.ok) return fail(db, row, result);
    const since = context.now.getTime() - IMPORT_DAYS * DAY_MS;
    const recent = result.items.filter((item) => item.publishedAt.getTime() >= since && item.publishedAt.getTime() <= context.now.getTime() + DAY_MS);
    if (recent.length) {
      const { error } = await db
        .from("content_items")
        .upsert(recent.map((item) => importRow(row, item)), { onConflict: "workspace_id,provider,external_id", ignoreDuplicates: true });
      if (error) throw new Error(`Could not save imported videos: ${error.message}`);
    }
    // The adapter stops paging at the window's start (and moves on to its next list, if it has one).
    const page = (payload.page ?? 0) + 1;
    if (result.next && page < MAX_PAGES) {
      more = true;
      // Queued while this run holds the key, so it runs again with the next cursor once this one ends.
      await enqueue(db, row.workspace_id, "sync_account_media", { account: row.id, cursor: result.next, page }, `sync_account_media:${row.id}`);
    }
  }
  if (more) return;

  const count = await db.from("content_items").select("id", { count: "exact", head: true }).eq("social_account_id", row.id);
  await setSync(db, row, { status: "ok", cursor: {}, item_count: count.count ?? 0, last_synced_at: context.now.toISOString(), error_code: null, last_error: null });
  await enqueue(db, row.workspace_id, "sync_metrics", { account: row.id }, `sync_metrics:${row.id}`);
  if (adapter.imports) await enqueue(db, row.workspace_id, "classify_content", {}, `classify_content:${row.workspace_id}`);
}

function targetOf(item: ItemRow): MetricTarget {
  return {
    externalId: item.external_id,
    mediaKind: item.media_kind,
    publishedAt: new Date(item.published_at),
    durationSec: item.duration_sec,
    contentType: item.content_type,
    language: item.language,
  };
}

async function saveMetrics(db: ServiceClient, item: ItemRow, values: MetricValues, at: Date) {
  const day = at.toISOString().slice(0, 10);
  const snapshot = await db.from("metric_snapshots").upsert(
    {
      content_item_id: item.id,
      workspace_id: item.workspace_id,
      day,
      views: values.views,
      reach: values.reach,
      likes: values.likes,
      comments: values.comments,
      shares: values.shares,
      saves: values.saves,
      watch_time_sec: values.watchTimeSec,
      avg_watch_sec: values.avgWatchSec,
      raw: values.raw as Json,
      captured_at: at.toISOString(),
    },
    { onConflict: "content_item_id,day" },
  );
  if (snapshot.error) throw new Error(`Could not save a metrics snapshot: ${snapshot.error.message}`);
  const latest = await db
    .from("content_items")
    .update({
      latest_views: values.views,
      latest_reach: values.reach,
      latest_likes: values.likes,
      latest_comments: values.comments,
      latest_shares: values.shares,
      latest_saves: values.saves,
      latest_watch_time_sec: values.watchTimeSec,
      latest_avg_watch_sec: values.avgWatchSec,
      metrics_at: at.toISOString(),
    })
    .eq("id", item.id);
  if (latest.error) throw new Error(`Could not save the latest metrics: ${latest.error.message}`);
}

/**
 * Metrics for one item (an hour, a day and a week after the app published
 * it) or, batch by batch, for every item of the account.
 */
export async function syncMetrics({ db, job }: JobContext) {
  const payload = MetricsPayload.parse(job.payload);
  const loaded = await loadAccount(db, job.workspace_id, payload.account);
  if (!loaded) return;
  const { row, timeZone } = loaded;
  const adapter = analyticsAdapterForAccount(row, testDeps.adapters);
  // A real account, and this server in mock mode: left alone.
  if (!adapter) return;
  const account = await readable(db, row, adapter);
  if (!account) return;
  const sync = await db.from("analytics_syncs").select("unsupported_metrics").eq("social_account_id", row.id).maybeSingle();
  const known = sync.data?.unsupported_metrics ?? [];
  const context = contextFor(row, timeZone, known);

  let query = db.from("content_items").select("*").eq("social_account_id", row.id).eq("workspace_id", row.workspace_id).order("id").limit(adapter.batchSize);
  if (payload.item) query = query.eq("id", payload.item);
  else if (payload.after) query = query.gt("id", payload.after);
  const items = await query;
  if (items.error) throw new Error(`Could not read items: ${items.error.message}`);
  if (items.data.length === 0) return;

  const result = await adapter.fetchMetrics(account, items.data.map(targetOf), context);
  if (!result.ok) return fail(db, row, result);
  for (const item of items.data) {
    const values = result.values.get(item.external_id);
    // No data yet stays null; it is never written as zero.
    if (values) await saveMetrics(db, item, values, context.now);
  }
  if (result.unsupported.length) {
    const merged = [...new Set([...known, ...result.unsupported])].slice(0, 50);
    await setSync(db, row, { status: "ok", unsupported_metrics: merged });
  }
  if (result.stopped) return fail(db, row, result.stopped);

  if (payload.item) return;
  if (items.data.length === adapter.batchSize) {
    await enqueue(db, row.workspace_id, "sync_metrics", { account: row.id, after: items.data.at(-1)!.id }, `sync_metrics:${row.id}`);
  } else {
    // The account's pass is complete: the recommendations see the new numbers.
    await enqueue(db, row.workspace_id, "compute_recommendations", {}, `compute_recommendations:${row.workspace_id}`);
  }
}

/**
 * Labels imported items the classifier has not looked at yet, 20 at a time:
 * with a model while the day's allowance lasts, by the rules after. A label a
 * person chose is never replaced.
 */
export async function classifyContent({ db, job }: JobContext) {
  const { data, error } = await db
    .from("content_items")
    .select("id, caption, language")
    .eq("workspace_id", job.workspace_id)
    .eq("origin", "imported")
    .is("classified_at", null)
    .or("content_type_source.is.null,content_type_source.eq.classifier")
    .order("published_at", { ascending: false })
    .limit(CLASSIFY_BATCH);
  if (error) throw new Error(`Could not read items to classify: ${error.message}`);
  if (data.length === 0) return;
  const labels = await classifyBatch(
    job.workspace_id,
    data.map((item) => ({ id: item.id, text: item.caption, language: item.language })),
    { db, ...testDeps.router },
  );
  const at = now().toISOString();
  for (const item of data) {
    const label = labels.get(item.id);
    const update = label && item.caption.trim()
      ? { content_type: label.type, content_type_source: "classifier" as const, content_type_confidence: label.confidence, classified_at: at }
      : { classified_at: at };
    const saved = await db
      .from("content_items")
      .update(update)
      .eq("id", item.id)
      .or("content_type_source.is.null,content_type_source.eq.classifier");
    if (saved.error) throw new Error(`Could not save a label: ${saved.error.message}`);
  }
  if (data.length === CLASSIFY_BATCH) {
    await enqueue(db, job.workspace_id, "classify_content", {}, `classify_content:${job.workspace_id}`);
  }
}
