import "server-only";
import { overriddenByCampaign } from "@/lib/facts/crosscheck";
import { unreadableDetails } from "@/lib/facts/readable";
import { embedTexts, queryInput } from "@/lib/ai/embed";
import type { RouterDeps } from "@/lib/ai/router";
import type { ContentType, Tone } from "@/lib/analytics/taxonomy";
import { filledValue, sameWords } from "@/lib/campaigns/format";
import type { Channel, DesiredAction, FactAttributeName, FactValue, Objective } from "@/lib/campaigns/model";
import { offeredAsPhoto } from "@/lib/campaigns/photo-words";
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
    /** Facts, and kinds of fact, the owner chose to leave out of the posts. */
    excludedFactIds: string[];
    excludedAttributes: FactAttributeName[];
  };
  facts: ContextFact[];
  /**
   * The source facts the owner left out: posts must never state them (checked
   * in check_post), and their values are taken out of what the writer reads.
   */
  excluded: ContextFact[];
  chunks: { id: string; sourceId: string; page: number | null; content: string }[];
  style: { tone: Json; visual: Json } | null;
  voiceNotes: string;
  /**
   * Photos the posts may use: never the logo, never an image an image model
   * made, except the post's own illustration when the context was read for
   * one post (savedContext's `post`).
   */
  assets: ContextAsset[];
  /** Backgrounds an image model made in the brand's look (textures, never another post's illustration). */
  backgrounds: ContextAsset[];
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

export interface ContextAsset {
  id: string;
  description: string | null;
  role: string | null;
  focus: { x: number; y: number } | null;
  colors: string[];
  /** A copy with its plain background removed exists (assets.cutout_path), so the product can stand free on the page. */
  cutout?: boolean;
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
    excludedFactIds: row.excluded_fact_ids ?? [],
    excludedAttributes: (row.excluded_attributes ?? []) as FactAttributeName[],
  };
}

/** Whether the owner left this fact out of the campaign's posts. */
export function isExcluded(campaign: CampaignRow, fact: { id: string; attribute: string }): boolean {
  return (campaign.excluded_fact_ids ?? []).includes(fact.id) || (campaign.excluded_attributes ?? []).includes(fact.attribute);
}

/** The campaign's source facts the owner left out, so the check can catch any that slips into a post. */
async function excludedFacts(db: ServiceClient, campaign: CampaignRow): Promise<ContextFact[]> {
  const ids = campaign.excluded_fact_ids ?? [];
  const attributes = campaign.excluded_attributes ?? [];
  if (ids.length === 0 && attributes.length === 0) return [];
  const sources = await db.from("campaign_sources").select("source_id").eq("campaign_id", campaign.id);
  if (sources.error) throw new Error(`Could not read the campaign's sources: ${sources.error.message}`);
  const sourceIds = sources.data.map((row) => row.source_id);
  const filters = [
    ids.length ? `id.in.(${ids.join(",")})` : null,
    attributes.length && sourceIds.length ? `and(source_id.in.(${sourceIds.join(",")}),attribute.in.(${attributes.join(",")}))` : null,
  ].filter(Boolean);
  if (filters.length === 0) return [];
  const { data, error } = await db
    .from("facts")
    .select("id, source_id, subject, attribute, value_text, value_number, currency, value_date, page")
    .eq("workspace_id", campaign.workspace_id)
    .neq("status", "rejected")
    .or(filters.join(","))
    .limit(500);
  if (error) throw new Error(`Could not read the facts left out: ${error.message}`);
  return data.map((row) => toFact(row as FactRow));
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

function asAsset(row: { id: string; description: string | null; tags: Json }): ContextAsset {
  // Read defensively: the column arrives with the cutout migration.
  const cutout = typeof (row as { cutout_path?: string | null }).cutout_path === "string";
  const tags = (row.tags ?? {}) as { role?: unknown; focus?: { x?: unknown; y?: unknown }; colors?: unknown };
  const focus =
    tags.focus && typeof tags.focus.x === "number" && typeof tags.focus.y === "number" ? { x: tags.focus.x, y: tags.focus.y } : null;
  return {
    id: row.id,
    description: row.description,
    role: typeof tags.role === "string" ? tags.role : null,
    focus,
    colors: Array.isArray(tags.colors) ? tags.colors.filter((color): color is string => typeof color === "string").slice(0, 5) : [],
    ...(cutout ? { cutout } : {}),
  };
}

/** What an asset's tags say about who made it and for what. */
const madeBy = (tags: Json) => {
  const value = (tags ?? {}) as { generated?: unknown; role?: unknown; post?: unknown };
  return { generated: value.generated === true, role: typeof value.role === "string" ? value.role : null, post: typeof value.post === "string" ? value.post : null };
};

/**
 * The workspace's style, voice and images. Images an image model made are
 * kept apart from the photos: generated backgrounds are offered as textures
 * only, and an illustration made for one post is that post's alone, offered
 * (as a photo) only when `post` is that post, so a redesign can keep it and no
 * other post ever shows it. They are left out in the query, not after it, so
 * however many the app makes they never crowd real photos out of the window.
 */
async function surroundings(db: ServiceClient, campaign: CampaignRow, post?: string) {
  const [style, kit, assets, textures, own] = await Promise.all([
    db.from("style_profiles").select("tone, visual").eq("workspace_id", campaign.workspace_id).maybeSingle(),
    db.from("brand_kits").select("voice_notes, logo_source_id").eq("workspace_id", campaign.workspace_id).maybeSingle(),
    // Business photos and this campaign's own, never another campaign's (campaign_assets).
    db
      .rpc("campaign_assets", { campaign: campaign.id })
      // created_at is selected because a function's rows can only be ordered by a column they return.
      // Every column, so a photo's cutout (assets.cutout_path, once it exists) is known without naming it.
      .select("*")
      .eq("workspace_id", campaign.workspace_id)
      .eq("kind", "image")
      .not("tags", "cs", JSON.stringify({ generated: true }))
      .order("created_at", { ascending: false })
      .limit(MAX_ASSETS * 2),
    db
      .from("assets")
      .select("id, description, tags, source_id")
      .eq("workspace_id", campaign.workspace_id)
      .eq("kind", "image")
      .is("source_id", null)
      .contains("tags", { generated: true, role: "texture" })
      .order("created_at", { ascending: false })
      .limit(6),
    post
      ? db
          .from("assets")
          .select("id, description, tags, source_id")
          .eq("workspace_id", campaign.workspace_id)
          .eq("kind", "image")
          .is("source_id", null)
          .contains("tags", { generated: true, role: "illustration", post })
          .order("created_at", { ascending: false })
          .limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (assets.error || textures.error || own.error) throw new Error("Could not read the workspace's images");
  const logoSource = kit.data?.logo_source_id ?? null;
  const rows = assets.data.map((row) => ({ ...asAsset(row), sourceId: row.source_id, ...madeBy(row.tags) }));
  // The brand logo is drawn in its own place, whole: it is never offered as a post's photo. Nor is
  // an image that is mostly words (a flyer, a text card, a test square) unless the words are this campaign's.
  const words = { name: campaign.name, keyMessage: campaign.key_message };
  const photos = rows.filter((row) => !row.generated && (logoSource === null || row.sourceId !== logoSource) && offeredAsPhoto(row, words));
  const strip = (row: { id: string; description: string | null; role: string | null; focus: ContextAsset["focus"]; colors: string[]; cutout?: boolean }): ContextAsset => ({
    id: row.id,
    description: row.description,
    role: row.role,
    focus: row.focus,
    colors: row.colors,
    ...(row.cutout ? { cutout: true } : {}),
  });
  // Belt and braces: only this post's own illustration, whatever the query matched.
  const ownIllustration = (own.data ?? [])
    .map((row) => ({ ...asAsset(row), ...madeBy(row.tags) }))
    .filter((row) => row.generated && row.role === "illustration" && row.post === post);
  return {
    style: style.data ? { tone: style.data.tone, visual: style.data.visual } : null,
    voiceNotes: kit.data?.voice_notes ?? "",
    assets: [...ownIllustration, ...photos.slice(0, MAX_ASSETS)].map(strip),
    backgrounds: textures.data.map(asAsset).filter((row) => row.role === "texture").map(strip),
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

  const [facts, chunks, around, ownFiles] = await Promise.all([
    db.rpc("campaign_facts", { campaign: campaign.id, query: embedding, k: MAX_FACTS }),
    db.rpc("match_campaign_chunks", { campaign: campaign.id, query: embedding, k: MAX_CHUNKS }),
    surroundings(db, campaign),
    db.from("sources").select("id").eq("campaign_id", campaign.id),
  ]);
  if (facts.error) throw new Error(`Could not read the campaign's facts: ${facts.error.message}`);
  if (ownFiles.error) throw new Error(`Could not read the campaign's own files: ${ownFiles.error.message}`);
  if (chunks.error) throw new Error(`Could not read the campaign's sources: ${chunks.error.message}`);

  const ordered = [...facts.data].sort(
    (a, b) => (a.distance ?? Number.POSITIVE_INFINITY) - (b.distance ?? Number.POSITIVE_INFINITY),
  );
  // What the owner left out is never given to the writer, nor a detail read so
  // badly from its file that nobody could read it (see lib/facts/readable.ts).
  const unreadable = unreadableDetails(
    ordered.map((row) => {
      const fact = row as FactRow;
      return { id: fact.id, sourceId: fact.source_id ?? "", subject: fact.subject, value: fact.value_text, attribute: fact.attribute };
    }),
  );
  // The campaign's own details (its files, or confirmed for it) beat the business files' (a promotion's price).
  const ownIds = new Set(ownFiles.data.map((file) => file.id));
  const overridden = overriddenByCampaign(
    ordered.map((row) => {
      const fact = row as FactRow;
      // A fact with no file was confirmed for this campaign: its own.
      return { id: fact.id, subject: fact.subject, attribute: fact.attribute, own: !fact.source_id || ownIds.has(fact.source_id) };
    }),
  );
  const contextFacts = ordered
    .map((row) => toFact(row as FactRow))
    .filter((fact) => !isExcluded(campaign, fact) && !unreadable.has(fact.id) && !overridden.has(fact.id));
  const excluded = await excludedFacts(db, campaign);
  // ...and a detail only a left-out fact would give is not missing either.
  const missing = missingFields(
    campaign.objective,
    campaign.desired_action,
    contextFacts,
    campaign.target_url,
    (campaign.excluded_attributes ?? []) as FactAttributeName[],
    excluded,
  );
  const awaiting = await awaitingFacts(db, campaign, missing);
  const context: GenerationContext = {
    campaign: campaignOf(campaign),
    facts: contextFacts,
    excluded,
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

/**
 * The same grounding again, from the snapshot generation saved. Read for one
 * post (`post`), it also offers that post's own illustration as a photo.
 */
export async function savedContext(db: ServiceClient, campaign: CampaignRow, options: { post?: string } = {}): Promise<GenerationContext> {
  const snapshot = campaign.context as Partial<ContextSnapshot> | null;
  const factIds = snapshot?.factIds ?? [];
  const chunkIds = snapshot?.chunkIds ?? [];
  const awaited = snapshot?.awaiting ?? {};
  // Facts that waited for a person when the posts were written count once they may be used.
  const usableIds = [...new Set([...factIds, ...Object.values(awaited).flat()])];
  const [facts, manual, chunks, around, resolved, excluded] = await Promise.all([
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
    surroundings(db, campaign, options.post),
    db
      .from("flags")
      .select("field, detail, resolution_value, post_variants(language)")
      .eq("campaign_id", campaign.id)
      .eq("kind", "missing_fact")
      .eq("status", "resolved")
      .not("resolution_value", "is", null),
    excludedFacts(db, campaign),
  ]);
  if (facts.error || manual.error || chunks.error || resolved.error) throw new Error("Could not read the campaign's grounding");
  const supplied = new Map<string, { field: ChecklistField; language: string; value: string }>();
  // A value filled in from a file's fact is that fact's, not a person's: it
  // counts only while the fact still gives it, so a correction or rejection
  // leaves the old value with nothing behind it, for the check to catch.
  const fills: { from: string; field: ChecklistField; language: string; value: string }[] = [];
  for (const row of resolved.data) {
    const language = row.post_variants?.language;
    if (!language || !row.resolution_value || !isChecklistField(row.field)) continue;
    const from = (row.detail as { filled_from?: unknown } | null)?.filled_from;
    if (typeof from === "string") fills.push({ from, field: row.field, language, value: row.resolution_value });
    else supplied.set(`${row.field} ${language}`, { field: row.field, language, value: row.resolution_value });
  }
  const unread = [...new Set(fills.map((fill) => fill.from))].filter((id) => !usableIds.includes(id));
  const filled = unread.length
    ? await db
        .from("facts")
        .select("id, source_id, subject, attribute, value_text, value_number, currency, value_date, page")
        .eq("workspace_id", campaign.workspace_id)
        .in("id", unread)
        .or(USABLE)
    : { data: [], error: null };
  if (filled.error) throw new Error(`Could not read the facts filled into the posts: ${filled.error.message}`);
  const byId = new Map<string, ContextFact>();
  for (const row of [...(facts.data ?? []), ...(manual.data ?? []), ...(filled.data ?? [])]) byId.set(row.id, toFact(row as FactRow));
  const contextFacts = [...byId.values()].filter((fact) => !isExcluded(campaign, fact));
  for (const fill of fills) {
    const fact = contextFacts.find((candidate) => candidate.id === fill.from && candidate.attribute === fill.field);
    const now = fact && filledValue({ value_text: fact.valueText, value_number: fact.valueNumber, currency: fact.currency, value_date: fact.valueDate }, fill.field, fill.language);
    const key = `${fill.field} ${fill.language}`;
    if (now && sameWords(now, fill.value) && !supplied.has(key)) supplied.set(key, { field: fill.field, language: fill.language, value: fill.value });
  }
  // Required details are worked out again, so a confirmed one is no longer
  // missing; one only a left-out fact would give never is.
  const missing = missingFields(
    campaign.objective,
    campaign.desired_action,
    contextFacts,
    campaign.target_url,
    (campaign.excluded_attributes ?? []) as FactAttributeName[],
    excluded,
  );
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
    excluded,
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
