import type { RouterDeps } from "@/lib/ai/router";
import { ITEM_COLUMNS, toInputs } from "@/lib/analytics/inputs";
import { measure } from "@/lib/analytics/measure";
import { phraseRecommendation, type Labels } from "@/lib/analytics/phrase";
import { recommend, type Recommendation } from "@/lib/analytics/recommend";
import { median } from "@/lib/analytics/stats";
import type { Tone } from "@/lib/analytics/taxonomy";
import type { ServiceClient } from "@/lib/db/service";
import type { Json } from "@/lib/db/types";
import type { JobContext } from "@/lib/jobs/runner";
import en from "@/messages/en.json";
import ko from "@/messages/ko.json";

/**
 * compute_recommendations, nightly and on demand: measures every item of the
 * workspace, keeps the recommendations the data supports (a card a person
 * dismissed stays dismissed; one the data no longer supports goes stale),
 * phrases a few new ones, and fills in what campaigns started from a card
 * actually did.
 */

/** Model wording per run, so a run stays well under a minute. */
const PHRASE_PER_RUN = 3;
/** Rows read per workspace: the board's own bound. */
const MAX_ITEMS = 5000;

let testDeps: { now?: () => Date; router?: Omit<RouterDeps, "db"> } = {};
export function setRecommendationDepsForTests(deps: typeof testDeps) {
  testDeps = deps;
}

const MESSAGES = { en, ko } as const;

/** What a card is about, in each interface language ("Entertaining, Korean"). */
export function subjectOf(recommendation: Pick<Recommendation, "value">): Labels {
  const label = (locale: "en" | "ko") => {
    const m = MESSAGES[locale];
    return Object.entries(recommendation.value)
      .map(([dimension, value]) => {
        switch (dimension) {
          case "content_type":
            return m.contentTypes.types[value as keyof typeof m.contentTypes.types] ?? value;
          case "tone":
            return m.contentTypes.tones[value as keyof typeof m.contentTypes.tones] ?? value;
          case "media_kind":
            return m.insights.mediaKinds[value as keyof typeof m.insights.mediaKinds] ?? value;
          case "daypart":
            return m.insights.dayparts[value as keyof typeof m.insights.dayparts] ?? value;
          case "provider":
            return m.campaigns.channels[value as keyof typeof m.campaigns.channels] ?? value;
          case "language":
            return new Intl.DisplayNames([locale], { type: "language", fallback: "code" }).of(value) ?? value;
          case "weekday":
            return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + Number(value))));
          default:
            return value;
        }
      })
      .join(", ");
  };
  return { en: label("en"), ko: label("ko") };
}

async function tonesOf(db: ServiceClient, workspaceId: string, campaignIds: string[]) {
  const tones = new Map<string, Tone | null>();
  if (campaignIds.length === 0) return tones;
  const { data, error } = await db.from("campaigns").select("id, tone").eq("workspace_id", workspaceId).in("id", campaignIds);
  if (error) throw new Error(`Could not read campaigns: ${error.message}`);
  for (const row of data) tones.set(row.id, row.tone);
  return tones;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function computeRecommendations({ db, job }: JobContext) {
  const ws = job.workspace_id;
  const now = testDeps.now?.() ?? new Date();
  const workspace = await db.from("workspaces").select("timezone").eq("id", ws).single();
  if (workspace.error) throw new Error(`Could not load the workspace: ${workspace.error.message}`);
  const rows = await db.from("content_items").select(ITEM_COLUMNS).eq("workspace_id", ws).order("published_at", { ascending: false }).limit(MAX_ITEMS);
  if (rows.error) throw new Error(`Could not read items: ${rows.error.message}`);
  const campaignIds = [...new Set(rows.data.map((row) => row.campaign_id).filter((id): id is string => id !== null))];
  const measured = measure(toInputs(rows.data, await tonesOf(db, ws, campaignIds)), now, workspace.data.timezone);
  const found = recommend(measured);

  const existing = await db.from("recommendations").select("id, key, kind, status, evidence, phrased_by").eq("workspace_id", ws);
  if (existing.error) throw new Error(`Could not read recommendations: ${existing.error.message}`);
  const known = new Map(existing.data.map((row) => [row.key, row]));
  let phrased = 0;

  for (const rec of found) {
    const before = known.get(rec.key);
    const changed = !before || before.kind !== rec.kind || (before.evidence as { n?: number }).n !== rec.evidence.n;
    const values: Record<string, unknown> = {
      workspace_id: ws,
      key: rec.key,
      kind: rec.kind,
      metric: rec.metric,
      dimension: rec.dimension,
      value: rec.value,
      evidence: rec.evidence,
      computed_at: now.toISOString(),
      status: before?.status === "dismissed" ? "dismissed" : "active",
    };
    // New or changed cards get new wording (or the template); unchanged ones keep theirs.
    if (changed) {
      const phrasing = phrased < PHRASE_PER_RUN ? await phraseRecommendation(ws, rec, subjectOf(rec), { db, ...testDeps.router }) : null;
      if (phrasing) phrased++;
      values.phrasing = phrasing ?? {};
      values.phrased_by = phrasing ? "model" : "template";
    }
    const saved = await db.from("recommendations").upsert(values as never, { onConflict: "workspace_id,key" });
    if (saved.error) throw new Error(`Could not save a recommendation: ${saved.error.message}`);
  }

  const keys = new Set(found.map((rec) => rec.key));
  const stale = existing.data.filter((row) => row.status === "active" && !keys.has(row.key)).map((row) => row.id);
  if (stale.length) {
    const marked = await db.from("recommendations").update({ status: "stale" }).in("id", stale);
    if (marked.error) throw new Error(`Could not mark stale recommendations: ${marked.error.message}`);
  }

  await recordActuals(db, ws, measured);
}

/** Predicted against actual: the mature results of campaigns started from each card. */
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
  const recs = await db.from("recommendations").select("id, metric, actual").in("id", [...byRecommendation.keys()]);
  if (recs.error) throw new Error(`Could not read recommendations: ${recs.error.message}`);
  for (const rec of recs.data) {
    const campaigns = byRecommendation.get(rec.id)!;
    const items = measured.filter((item) => item.campaignId !== null && campaigns.has(item.campaignId));
    const metric = (item: (typeof items)[number]) => (rec.metric === "views" ? item.lift : item.rateLift);
    const mature = items.filter((item) => item.mature && metric(item) !== null).map((item) => metric(item)!);
    const actual = {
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
