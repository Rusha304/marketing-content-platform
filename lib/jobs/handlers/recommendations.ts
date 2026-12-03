import type { RouterDeps } from "@/lib/ai/router";
import { ITEM_COLUMNS, toInputs } from "@/lib/analytics/inputs";
import { measure } from "@/lib/analytics/measure";
import { numbersMatch, phraseRecommendation, type Phrasing } from "@/lib/analytics/phrase";
import { MAX_RECOMMENDATIONS, recommend, type Evidence, type Recommendation } from "@/lib/analytics/recommend";
import { subjectOf } from "@/lib/analytics/subject";
import { allItems } from "@/lib/analytics/items";
import { median } from "@/lib/analytics/stats";
import type { Tone } from "@/lib/analytics/taxonomy";
import type { ServiceClient } from "@/lib/db/service";
import type { Json } from "@/lib/db/types";
import type { JobContext } from "@/lib/jobs/runner";

/**
 * compute_recommendations, nightly and on demand: measures every item of the
 * workspace, keeps the recommendations the data supports (a card a person
 * dismissed stays dismissed; one the data no longer supports goes stale),
 * phrases a few new ones, and fills in what campaigns started from a card
 * actually did.
 */

/** Model calls per run, accepted or not, and the time they may take, so a run stays around a minute at most. */
const PHRASE_PER_RUN = 3;
const PHRASE_BUDGET_MS = 30_000;

let testDeps: { now?: () => Date; router?: Omit<RouterDeps, "db"> } = {};
export function setRecommendationDepsForTests(deps: typeof testDeps) {
  testDeps = deps;
}

export { subjectOf };

async function tonesOf(db: ServiceClient, workspaceId: string, campaignIds: string[]) {
  const tones = new Map<string, Tone | null>();
  if (campaignIds.length === 0) return tones;
  const { data, error } = await db.from("campaigns").select("id, tone").eq("workspace_id", workspaceId).in("id", campaignIds);
  if (error) throw new Error(`Could not read campaigns: ${error.message}`);
  for (const row of data) tones.set(row.id, row.tone);
  return tones;
}

/** Equal as JSON, whatever order the keys are in (the database keeps its own). */
const canonical = (value: unknown): unknown =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, inner]) => [key, canonical(inner)]))
    : value;
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

export async function computeRecommendations({ db, job }: JobContext) {
  const ws = job.workspace_id;
  const now = testDeps.now?.() ?? new Date();
  const workspace = await db.from("workspaces").select("timezone").eq("id", ws).single();
  if (workspace.error) throw new Error(`Could not load the workspace: ${workspace.error.message}`);
  // A page at a time: the Data API returns at most 1,000 rows a request.
  const rows = { data: (await allItems<Parameters<typeof toInputs>[0][number]>(db, ws, ITEM_COLUMNS)).rows };
  const campaignIds = [...new Set(rows.data.map((row) => row.campaign_id).filter((id): id is string => id !== null))];
  const measured = measure(toInputs(rows.data, await tonesOf(db, ws, campaignIds)), now, workspace.data.timezone);
  const existing = await db.from("recommendations").select("id, key, kind, status, evidence, phrasing, phrased_by").eq("workspace_id", ws);
  if (existing.error) throw new Error(`Could not read recommendations: ${existing.error.message}`);
  const known = new Map(existing.data.map((row) => [row.key, row]));
  // A dismissed card keeps its key out of the eight shown, so the next strongest takes its place.
  const dismissed = new Set(existing.data.filter((row) => row.status === "dismissed").map((row) => row.key));
  const found = recommend(measured, Infinity)
    .filter((rec) => !dismissed.has(rec.key))
    .slice(0, MAX_RECOMMENDATIONS);
  // Model calls, accepted or not: a model that keeps failing the number check costs at most this many a run.
  let attempts = 0;
  const started = Date.now();

  for (const rec of found) {
    const before = known.get(rec.key);
    // New wording when the card is new or says something else (kind, confidence, n), and whenever
    // kept model wording states a number the new evidence no longer has.
    const previous = (before?.evidence ?? {}) as Partial<Recommendation["evidence"]>;
    const stillTrue = (phrasing: unknown) => {
      const parsed = (phrasing ?? {}) as Partial<Phrasing>;
      const texts = [parsed.en?.headline, parsed.en?.body, parsed.ko?.headline, parsed.ko?.body];
      return texts.every((text) => typeof text === "string" && numbersMatch(text, rec.evidence));
    };
    const changed =
      !before ||
      before.kind !== rec.kind ||
      previous.confidence !== rec.evidence.confidence ||
      previous.n !== rec.evidence.n ||
      (before.phrased_by === "model" && !stillTrue(before.phrasing));
    const values: Record<string, unknown> = {
      kind: rec.kind,
      metric: rec.metric,
      dimension: rec.dimension,
      value: rec.value,
      evidence: rec.evidence,
      computed_at: now.toISOString(),
    };
    if (changed) {
      const inTime = Date.now() - started < PHRASE_BUDGET_MS;
      const phrasing = inTime && attempts++ < PHRASE_PER_RUN ? await phraseRecommendation(ws, rec, subjectOf(rec), { db, ...testDeps.router }) : null;
      values.phrasing = phrasing ?? {};
      values.phrased_by = phrasing ? "model" : "template";
    }
    if (!before) {
      // A new card. One that appeared meanwhile is left to the next run.
      const inserted = await db
        .from("recommendations")
        .upsert({ workspace_id: ws, key: rec.key, status: "active", ...values } as never, { onConflict: "workspace_id,key", ignoreDuplicates: true });
      if (inserted.error) throw new Error(`Could not save a recommendation: ${inserted.error.message}`);
      continue;
    }
    // The status is never written from what was read earlier, so a dismissal made while this ran stands.
    const updated = await db.from("recommendations").update(values as never).eq("id", before.id);
    if (updated.error) throw new Error(`Could not save a recommendation: ${updated.error.message}`);
    const revived = await db.from("recommendations").update({ status: "active" }).eq("id", before.id).eq("status", "stale");
    if (revived.error) throw new Error(`Could not save a recommendation: ${revived.error.message}`);
  }

  const keys = new Set(found.map((rec) => rec.key));
  const stale = existing.data.filter((row) => row.status === "active" && !keys.has(row.key)).map((row) => row.id);
  if (stale.length) {
    const marked = await db.from("recommendations").update({ status: "stale" }).in("id", stale).eq("status", "active");
    if (marked.error) throw new Error(`Could not mark stale recommendations: ${marked.error.message}`);
  }

  await recordActuals(db, ws, measured);
}

/**
 * Predicted against actual: the mature results of campaigns started from each
 * card. The prediction is the card's conservative estimate when its first
 * campaign was recorded, kept from then on: the card's own estimate later
 * takes in those campaigns' results, and would drift towards them.
 */
async function recordActuals(db: ServiceClient, ws: string, measured: ReturnType<typeof measure>) {
  const linked = await db.from("campaigns").select("id, recommendation_id").eq("workspace_id", ws).not("recommendation_id", "is", null);
  if (linked.error) throw new Error(`Could not read campaigns: ${linked.error.message}`);
  const byRecommendation = new Map<string, Set<string>>();
  for (const row of linked.data) {
    const set = byRecommendation.get(row.recommendation_id!) ?? new Set<string>();
    set.add(row.id);
    byRecommendation.set(row.recommendation_id!, set);
  }
  if (byRecommendation.size === 0) return;
  const recs = await db.from("recommendations").select("id, metric, evidence, actual").in("id", [...byRecommendation.keys()]);
  if (recs.error) throw new Error(`Could not read recommendations: ${recs.error.message}`);
  for (const rec of recs.data) {
    const campaigns = byRecommendation.get(rec.id)!;
    const items = measured.filter((item) => item.campaignId !== null && campaigns.has(item.campaignId));
    const metric = (item: (typeof items)[number]) => (rec.metric === "views" ? item.lift : item.rateLift);
    const mature = items.filter((item) => item.mature && metric(item) !== null).map((item) => metric(item)!);
    const before = (rec.actual ?? null) as { predicted?: number | null } | null;
    const actual = {
      predicted: before && "predicted" in before ? (before.predicted ?? null) : ((rec.evidence as unknown as Evidence | null)?.shrunk ?? null),
      n: mature.length,
      maturing: items.filter((item) => !item.mature).length,
      median: mature.length ? median(mature) : null,
      campaigns: campaigns.size,
    };
    if (same(actual, rec.actual)) continue;
    const saved = await db.from("recommendations").update({ actual: actual as Json }).eq("id", rec.id);
    if (saved.error) throw new Error(`Could not save results: ${saved.error.message}`);
  }
}
