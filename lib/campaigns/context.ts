import "server-only";
import { embedTexts, queryInput } from "@/lib/ai/embed";
import type { RouterDeps } from "@/lib/ai/router";
import type { ContentType, Tone } from "@/lib/analytics/taxonomy";
import type { Channel, DesiredAction, FactAttributeName, FactValue, Objective } from "@/lib/campaigns/model";
import { CHANNEL_LIMITS, type ChannelLimits } from "@/lib/channels/specs";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { alternatives, missingFields } from "@/lib/facts/checklist";
import { CHECKLIST_FIELDS, type ChecklistField } from "@/lib/facts/placeholders";

export type CampaignRow = Database["public"]["Tables"]["campaigns"]["Row"];

/** Facts beyond these are left out of a prompt. */
const MAX_FACTS = 40;
/** Context excerpts per prompt (the spec's "top 12 chunks"). */
const MAX_CHUNKS = 12;
/** Image assets offered to the model to choose from. */
const MAX_ASSETS = 20;

export interface ContextFact extends FactValue {
  sourceId: string | null;
  page: number | null;
}

/** Everything a generation step grounds its writing in. */
export interface GenerationContext {
  campaign: {
    id: string;
    workspaceId: string;
    name: string;
    audience: string;
    objective: Objective;
    objectiveDetails: string | null;
    desiredAction: DesiredAction;
    targetUrl: string | null;
    keyMessage: string | null;
    channels: Channel[];
    languages: string[];
    contentType: ContentType | null;
    tone: Tone | null;
  };
  facts: ContextFact[];
  chunks: { id: string; sourceId: string; page: number | null; content: string }[];
  style: { tone: Json; visual: Json } | null;
  voiceNotes: string;
  assets: { id: string; description: string | null }[];
  missing: ChecklistField[];
  /** Values people typed in for missing details, as written in each language. */
  supplied: { field: ChecklistField; language: string; value: string }[];
  limits: Record<Channel, ChannelLimits>;
  /**
   * Why a missing detail is missing, when facts could give it: they still wait
   * for a person ("awaiting_confirmation"), or a person confirmed them after
   * the posts were written ("confirmed_since").
   */
  waiting?: Partial<Record<ChecklistField, MissingReason>>;
}

export interface MissingReason {
  reason: "awaiting_confirmation" | "confirmed_since";
  facts: string[];
}

/** What generation saved on the campaign, so later steps use the same grounding. */
export interface ContextSnapshot {
  factIds: string[];
  chunkIds: string[];
  missing: ChecklistField[];
  /** Facts that would have given a missing detail but waited for a person, by detail. */
  awaiting?: Partial<Record<ChecklistField, string[]>>;
}

/** A source's fact may be used once a person confirmed it, or when it needs no person (see facts.needs_person). */
const USABLE = "status.eq.confirmed,and(status.eq.extracted,needs_person.is.false)";
/** At most this many waiting facts are named per missing detail. */
const MAX_WAITING = 10;

/** For each missing detail, the campaign's source facts that would give it but wait for a person. */
async function awaitingFacts(
  db: ServiceClient,
  campaign: CampaignRow,
  missing: ChecklistField[],
): Promise<Partial<Record<ChecklistField, string[]>>> {
  const wanted = new Map(missing.map((field) => [field, alternatives(campaign.objective, campaign.desired_action, field)]));
  const attributes = [...new Set([...wanted.values()].flat())];
  if (attributes.length === 0) return {};
  const sources = await db.from("campaign_sources").select("source_id").eq("campaign_id", campaign.id);
  if (sources.error) throw new Error(`Could not read the campaign's sources: ${sources.error.message}`);
  if (sources.data.length === 0) return {};
  const { data, error } = await db
    .from("facts")
    .select("id, attribute")
    .in("source_id", sources.data.map((row) => row.source_id))
    .eq("status", "extracted")
    .eq("needs_person", true)
    .in("attribute", attributes)
    .order("created_at")
    .limit(200);
  if (error) throw new Error(`Could not read facts waiting for a person: ${error.message}`);
  const found: Partial<Record<ChecklistField, string[]>> = {};
  for (const [field, options] of wanted) {
    const ids = data.filter((fact) => options.includes(fact.attribute)).map((fact) => fact.id).slice(0, MAX_WAITING);
    if (ids.length) found[field] = ids;
  }
  return found;
}

export function campaignOf(row: CampaignRow): GenerationContext["campaign"] {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    audience: row.audience,
    objective: row.objective,
    objectiveDetails: row.objective_details,
    desiredAction: row.desired_action,
    targetUrl: row.target_url,
    keyMessage: row.key_message,
    channels: row.channels,
    languages: row.languages,
    contentType: row.content_type,
    tone: row.tone,
  };
}

type FactRow = {
  id: string;
  source_id: string | null;
  subject: string;
  attribute: FactAttributeName;
  value_text: string;
  value_number: number | null;
  currency: string | null;
  value_date: string | null;
  page: number | null;
};

const toFact = (row: FactRow): ContextFact => ({
  id: row.id,
  sourceId: row.source_id,
  subject: row.subject,
  attribute: row.attribute,
  valueText: row.value_text,
  valueNumber: row.value_number === null ? null : Number(row.value_number),
  currency: row.currency,
  valueDate: row.value_date,
  page: row.page,
});

async function surroundings(db: ServiceClient, campaign: CampaignRow) {
  const [style, kit, assets] = await Promise.all([
    db.from("style_profiles").select("tone, visual").eq("workspace_id", campaign.workspace_id).maybeSingle(),
    db.from("brand_kits").select("voice_notes").eq("workspace_id", campaign.workspace_id).maybeSingle(),
    db
      .from("assets")
      .select("id, description")
      .eq("workspace_id", campaign.workspace_id)
      .eq("kind", "image")
      .order("created_at", { ascending: false })
      .limit(MAX_ASSETS),
  ]);
  return {
    style: style.data ? { tone: style.data.tone, visual: style.data.visual } : null,
    voiceNotes: kit.data?.voice_notes ?? "",
    assets: assets.data ?? [],
  };
}

/**
 * Gathers the grounding for a new draft: the campaign's facts closest to its
 * objective and message (plus every price, discount and date for the subjects
 * involved, and details people confirmed for it), the closest excerpts, the
 * style profile, the brand voice and the image assets; and works out which
 * required details are missing.
 */
export async function gatherContext(
  db: ServiceClient,
  campaign: CampaignRow,
  deps: Pick<RouterDeps, "mockMode"> = {},
): Promise<{ context: GenerationContext; snapshot: ContextSnapshot }> {
  const query = [campaign.objective, campaign.objective_details, campaign.key_message, campaign.audience, campaign.name]
    .filter(Boolean)
    .join(". ");
  const [vector] = await embedTexts([queryInput(query)], campaign.workspace_id, { db, mockMode: deps.mockMode });
  const embedding = JSON.stringify(vector);

  const [facts, chunks, around] = await Promise.all([
    db.rpc("campaign_facts", { campaign: campaign.id, query: embedding, k: MAX_FACTS }),
    db.rpc("match_campaign_chunks", { campaign: campaign.id, query: embedding, k: MAX_CHUNKS }),
    surroundings(db, campaign),
  ]);
  if (facts.error) throw new Error(`Could not read the campaign's facts: ${facts.error.message}`);
  if (chunks.error) throw new Error(`Could not read the campaign's sources: ${chunks.error.message}`);

  const ordered = [...facts.data].sort(
    (a, b) => (a.distance ?? Number.POSITIVE_INFINITY) - (b.distance ?? Number.POSITIVE_INFINITY),
  );
  const contextFacts = ordered.map((row) => toFact(row as FactRow));
  const missing = missingFields(campaign.objective, campaign.desired_action, contextFacts, campaign.target_url);
  const awaiting = await awaitingFacts(db, campaign, missing);
  const context: GenerationContext = {
    campaign: campaignOf(campaign),
    facts: contextFacts,
    chunks: chunks.data.map((chunk) => ({ id: chunk.id, sourceId: chunk.source_id, page: chunk.page, content: chunk.content })),
    ...around,
    missing,
    supplied: [],
    limits: CHANNEL_LIMITS,
    waiting: Object.fromEntries(
      Object.entries(awaiting).map(([field, facts]) => [field, { reason: "awaiting_confirmation", facts }]),
    ),
  };
  return {
    context,
    snapshot: {
      factIds: contextFacts.map((fact) => fact.id),
      chunkIds: context.chunks.map((chunk) => chunk.id),
      missing,
      awaiting,
    },
  };
}

/** The same grounding again, from the snapshot generation saved. */
export async function savedContext(db: ServiceClient, campaign: CampaignRow): Promise<GenerationContext> {
  const snapshot = campaign.context as Partial<ContextSnapshot> | null;
  const factIds = snapshot?.factIds ?? [];
  const chunkIds = snapshot?.chunkIds ?? [];
  const awaited = snapshot?.awaiting ?? {};
  // Facts that waited for a person when the posts were written count once they may be used.
  const usableIds = [...new Set([...factIds, ...Object.values(awaited).flat()])];
  const [facts, manual, chunks, around, resolved] = await Promise.all([
    usableIds.length
      ? db
          .from("facts")
          .select("id, source_id, subject, attribute, value_text, value_number, currency, value_date, page")
          .in("id", usableIds)
          .or(USABLE)
      : Promise.resolve({ data: [], error: null }),
    // Details confirmed since the draft count too.
    db
      .from("facts")
      .select("id, source_id, subject, attribute, value_text, value_number, currency, value_date, page")
      .eq("campaign_id", campaign.id)
      .eq("status", "confirmed"),
    chunkIds.length
      ? db.from("source_chunks").select("id, source_id, page, content").in("id", chunkIds).eq("quarantined", false)
      : Promise.resolve({ data: [], error: null }),
    surroundings(db, campaign),
    db
      .from("flags")
      .select("field, resolution_value, post_variants(language)")
      .eq("campaign_id", campaign.id)
      .eq("kind", "missing_fact")
      .eq("status", "resolved")
      .not("resolution_value", "is", null),
  ]);
  if (facts.error || manual.error || chunks.error || resolved.error) throw new Error("Could not read the campaign's grounding");
  const supplied = new Map<string, { field: ChecklistField; language: string; value: string }>();
  for (const row of resolved.data) {
    const language = row.post_variants?.language;
    if (!language || !row.resolution_value || !isChecklistField(row.field)) continue;
    supplied.set(`${row.field} ${language}`, { field: row.field, language, value: row.resolution_value });
  }
  const byId = new Map<string, ContextFact>();
  for (const row of [...(facts.data ?? []), ...(manual.data ?? [])]) byId.set(row.id, toFact(row as FactRow));
  const contextFacts = [...byId.values()];
  // Required details are worked out again, so a confirmed one is no longer missing.
  const missing = missingFields(campaign.objective, campaign.desired_action, contextFacts, campaign.target_url);
  const waiting: Partial<Record<ChecklistField, MissingReason>> = {};
  for (const [field, facts] of Object.entries(await awaitingFacts(db, campaign, missing))) {
    waiting[field as ChecklistField] = { reason: "awaiting_confirmation", facts };
  }
  for (const [field, ids] of Object.entries(awaited)) {
    const confirmed = (ids ?? []).filter((id) => byId.has(id));
    if (confirmed.length && !waiting[field as ChecklistField]) {
      waiting[field as ChecklistField] = { reason: "confirmed_since", facts: confirmed };
    }
  }
  return {
    campaign: campaignOf(campaign),
    facts: contextFacts,
    chunks: (chunks.data ?? []).map((chunk) => ({ id: chunk.id, sourceId: chunk.source_id, page: chunk.page, content: chunk.content })),
    ...around,
    missing,
    supplied: [...supplied.values()],
    limits: CHANNEL_LIMITS,
    waiting,
  };
}

function isChecklistField(value: string): value is ChecklistField {
  return (CHECKLIST_FIELDS as readonly string[]).includes(value);
}
