import { z } from "zod";
import { CROSSCHECK_FACTS_INSTRUCTIONS, extractFactsPrompt } from "@/lib/ai/prompts";
import { runTask, type RouterDeps } from "@/lib/ai/router";
import { generationsToday } from "@/lib/ai/quota";
import { CrosscheckFacts } from "@/lib/ai/schemas";
import { limits } from "@/lib/config";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { env } from "@/lib/env";
import {
  checkStatus,
  compareSecondReading,
  statesMoneyOrDate,
  findConflicts,
  ground,
  ruleBasedReading,
  scopeOf,
  sourceReading,
  storedReading,
  type CheckedFact,
  type FactChecks,
  type SecondFact,
  type SecondReading,
} from "@/lib/facts/crosscheck";
import type { JobContext } from "@/lib/jobs/runner";

/**
 * The payload names the source as `source`, not `source_id`, on purpose: a
 * check that fails must never fail the source (see markSubject in the
 * runner). Facts it could not check stay unchecked, and so wait for a person.
 */
const SourceStep = z.object({ source: z.uuid(), after: z.number().int().min(-1) });
const ConflictStep = z.object({ scope: z.literal("conflicts") });
const Payload = z.union([SourceStep, ConflictStep]);

type FactRow = Pick<
  Database["public"]["Tables"]["facts"]["Row"],
  | "id"
  | "source_id"
  | "chunk_id"
  | "subject"
  | "attribute"
  | "value_text"
  | "value_number"
  | "currency"
  | "value_date"
  | "status"
  | "check_status"
  | "checks"
  | "conflict_id"
  | "updated_at"
>;
const FACT_COLUMNS =
  "id, source_id, chunk_id, subject, attribute, value_text, value_number, currency, value_date, status, check_status, checks, conflict_id, updated_at";

/** Lets tests supply a model for the second reading; the job runner uses the defaults. */
export type CrosscheckDeps = Omit<RouterDeps, "db">;
let testDeps: CrosscheckDeps = {};
export function setCrosscheckDepsForTests(deps: CrosscheckDeps) {
  testDeps = deps;
}

const asFact = (row: FactRow): CheckedFact => ({
  id: row.id,
  sourceId: row.source_id,
  subject: row.subject,
  attribute: row.attribute,
  valueText: row.value_text,
  valueNumber: row.value_number === null ? null : Number(row.value_number),
  currency: row.currency,
  valueDate: row.value_date,
  reading: storedReading(row.checks as FactChecks | null),
});

async function enqueue(db: ServiceClient, workspaceId: string, payload: NonNullable<Json>, key: string) {
  const { error } = await db.rpc("enqueue_job", { ws: workspaceId, job: "crosscheck_facts", job_payload: payload, key });
  if (error) throw new Error(`Could not queue the fact check: ${error.message}`);
}

/** Queued once a source's facts are read (see ingestFacts). */
export async function queueSourceCheck(db: ServiceClient, workspaceId: string, sourceId: string) {
  await enqueue(db, workspaceId, { source: sourceId, after: -1 }, `crosscheck_facts:${sourceId}:-1`);
}

/** One at a time per workspace: a later request while it runs makes it run once more. */
async function queueConflicts(db: ServiceClient, workspaceId: string) {
  await enqueue(db, workspaceId, { scope: "conflicts" }, `crosscheck_facts:conflicts:${workspaceId}`);
}

/**
 * The second reading of a batch of chunks, compared with each fact. A model
 * reads them again when one is set up and the day's allowance lasts; offline,
 * past the allowance or when the model cannot answer, the rule-based pass
 * stands in, so a check never waits and never blocks anything.
 */
async function secondReadings(
  db: ServiceClient,
  workspaceId: string,
  chunks: { id: string; ordinal: number; page: number | null; content: string }[],
  facts: FactRow[],
): Promise<Map<string, SecondReading>> {
  const text = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  const byRules = () =>
    new Map(facts.map((fact) => [fact.id, ruleBasedReading(asFact(fact), text.get(fact.chunk_id!)!.content)]));

  const mock = testDeps.mockMode ?? env().AI_MOCK;
  if (mock) return byRules();
  if ((await generationsToday(db, workspaceId, ["crosscheck_facts"])) >= limits.ai.dailyFactCrosschecks) return byRules();

  let second: CrosscheckFacts["facts"];
  try {
    const answer = await runTask(
      {
        task: "crosscheck_facts",
        workspaceId,
        schema: CrosscheckFacts,
        instructions: CROSSCHECK_FACTS_INSTRUCTIONS,
        messages: [{ role: "user", content: extractFactsPrompt(chunks) }],
        media: "none",
        cacheInput: chunks.map((chunk) => [chunk.ordinal, chunk.content]),
        mock: () => ({ facts: [] }),
      },
      { db, ...testDeps },
    );
    second = answer.facts;
  } catch (error) {
    // Waiting for quota, a model that keeps answering wrongly, a provider down: the rules decide.
    console.warn("Second reading by model unavailable; checking by rules:", error instanceof Error ? error.message : error);
    return byRules();
  }
  const byOrdinal = new Map(chunks.map((chunk) => [chunk.ordinal, chunk]));
  const readings = new Map<string, SecondReading>();
  for (const fact of facts) {
    const chunk = text.get(fact.chunk_id!)!;
    const mine: SecondFact[] = second.filter((other) => byOrdinal.get(other.chunkOrdinal)?.id === chunk.id);
    readings.set(fact.id, compareSecondReading(asFact(fact), mine, chunk.content));
  }
  return readings;
}

/** Checks the facts read from the next batch of a source's chunks, one batch per step. */
async function checkSource(db: ServiceClient, workspaceId: string, sourceId: string, after: number) {
  const source = await db.from("sources").select("id").eq("id", sourceId).eq("workspace_id", workspaceId).maybeSingle();
  if (source.error) throw new Error(`Could not load the source: ${source.error.message}`);
  if (!source.data) return queueConflicts(db, workspaceId);

  const chunks = await db
    .from("source_chunks")
    .select("id, ordinal, page, content")
    .eq("source_id", sourceId)
    // Quarantined text is never offered to a model; no fact is read from it either.
    .eq("quarantined", false)
    .gt("ordinal", after)
    .order("ordinal")
    .limit(limits.ingest.factBatchChunks);
  if (chunks.error) throw new Error(`Could not read chunks: ${chunks.error.message}`);
  if (chunks.data.length === 0) return queueConflicts(db, workspaceId);

  const facts = await db
    .from("facts")
    .select(FACT_COLUMNS)
    .eq("source_id", sourceId)
    .neq("status", "rejected")
    .in("chunk_id", chunks.data.map((chunk) => chunk.id));
  if (facts.error) throw new Error(`Could not read facts: ${facts.error.message}`);

  if (facts.data.length > 0) {
    const readings = await secondReadings(db, workspaceId, chunks.data, facts.data);
    const content = new Map(chunks.data.map((chunk) => [chunk.id, chunk.content]));
    // How each chunk writes numbers and dates. It is kept with the checks because the
    // conflict step reads facts without their text and must read them the same way.
    const writing = new Map(chunks.data.map((chunk) => [chunk.id, sourceReading(chunk.content)]));
    const open = await openConflictIds(db, workspaceId);
    const checkedAt = new Date().toISOString();
    const noLongerAgreed: string[] = [];
    for (const fact of facts.data) {
      const reading = writing.get(fact.chunk_id!)!;
      const checks: FactChecks = {
        grounding: ground(asFact(fact), content.get(fact.chunk_id!)!, reading),
        second: readings.get(fact.id),
        checkedAt,
        ...(reading.language ? { reading } : {}),
      };
      // A conflict between sources is the conflict step's to set and to lift.
      const status = checkStatus(checks, fact.conflict_id !== null && open.has(fact.conflict_id));
      const saved = await saveIfUnchanged(db, workspaceId, fact, {
        checks: checks as unknown as NonNullable<Json>,
        check_status: status,
        states_money_or_date: statesMoneyOrDate(asFact(fact)),
      });
      if (saved && fact.check_status === "agreed" && status !== "agreed") noLongerAgreed.push(fact.id);
    }
    await recheckCitingPosts(db, workspaceId, noLongerAgreed);
  }

  const last = chunks.data.at(-1)!.ordinal;
  await enqueue(db, workspaceId, { source: sourceId, after: last }, `crosscheck_facts:${sourceId}:${last}`);
}

/**
 * Saves what the checks found, only if nobody changed the fact since it was
 * read: a value a person corrected meanwhile was reset to unchecked by the
 * database, and an "agreed" about its old value must not overwrite that.
 * Returns whether it was saved.
 */
async function saveIfUnchanged(
  db: ServiceClient,
  workspaceId: string,
  fact: FactRow,
  change: Database["public"]["Tables"]["facts"]["Update"],
): Promise<boolean> {
  const { data, error } = await db
    .from("facts")
    .update(change)
    .eq("id", fact.id)
    .eq("workspace_id", workspaceId)
    .eq("updated_at", fact.updated_at)
    .select("id");
  if (error) throw new Error(`Could not save a fact check: ${error.message}`);
  return data.length > 0;
}

/**
 * Posts that cite a fact which is no longer agreed (a conflict, say) are
 * checked again, so the claim it backed is flagged rather than left standing.
 * Only posts still being written or reviewed are checked; an approved post
 * keeps its approved version.
 */
async function recheckCitingPosts(db: ServiceClient, workspaceId: string, factIds: string[]) {
  for (const factId of factIds) {
    const { data, error } = await db
      .from("post_variants")
      .select("id, campaign_id")
      .eq("workspace_id", workspaceId)
      .in("status", ["draft", "in_review", "changes_requested"])
      .contains("claims", JSON.stringify([{ factId }]));
    if (error) throw new Error(`Could not find posts citing a fact: ${error.message}`);
    for (const post of data) {
      const queued = await db.rpc("enqueue_job", {
        ws: workspaceId,
        job: "check_post",
        job_payload: { post_id: post.id, campaign_id: post.campaign_id },
        key: `check_post:${post.id}`,
      });
      if (queued.error) throw new Error(`Could not queue a post's check: ${queued.error.message}`);
    }
  }
}

async function openConflictIds(db: ServiceClient, workspaceId: string): Promise<Set<string>> {
  const { data, error } = await db.from("fact_conflicts").select("id").eq("workspace_id", workspaceId).eq("status", "open");
  if (error) throw new Error(`Could not read conflicts: ${error.message}`);
  return new Set(data.map((row) => row.id));
}

/** Every fact of the workspace's sources that is not rejected, with its scope, a page at a time. */
async function sourceFacts(db: ServiceClient, workspaceId: string): Promise<(FactRow & { scope: string | null })[]> {
  const rows: (FactRow & { scope: string | null })[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("facts")
      .select(`${FACT_COLUMNS}, sources!facts_source_id_fkey!inner(id, campaign_id, pending_campaign)`)
      .eq("workspace_id", workspaceId)
      .not("source_id", "is", null)
      .neq("status", "rejected")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read facts: ${error.message}`);
    rows.push(...data.map(({ sources, ...fact }) => ({ ...fact, scope: scopeOf(sources) })));
    if (data.length < PAGE) return rows;
  }
}

/** Every conflict of the workspace: the open ones, and the decisions newest first, a page at a time. */
async function workspaceConflicts(db: ServiceClient, workspaceId: string) {
  const open = await db.from("fact_conflicts").select("id").eq("workspace_id", workspaceId).eq("status", "open");
  if (open.error) throw new Error(`Could not read conflicts: ${open.error.message}`);
  const decided: { id: string; chosen: string | null; members: Set<string> }[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("fact_conflicts")
      .select("id, chosen_fact_id, members")
      .eq("workspace_id", workspaceId)
      .eq("status", "resolved")
      .order("resolved_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read conflicts: ${error.message}`);
    decided.push(...data.map((row) => ({ id: row.id, chosen: row.chosen_fact_id, members: new Set(row.members) })));
    if (data.length < PAGE) break;
  }
  return { open: new Set(open.data.map((row) => row.id)), decided };
}

/**
 * Works out the conflicts between sources again, from scratch: open conflicts
 * that no longer hold go, new ones are opened, and each fact's status follows.
 * A group made only of facts a person kept ("Keep both") stays decided, and a
 * new fact with another value opens a new conflict. After "Use this value" the
 * others were rejected, so a group that forms again holds a fact someone sent
 * back to review, and opens again too.
 */
export async function recomputeConflicts(db: ServiceClient, workspaceId: string) {
  const facts = await sourceFacts(db, workspaceId);
  const { open, decided } = await workspaceConflicts(db, workspaceId);
  const byId = new Map(facts.map((fact) => [fact.id, fact]));

  const wanted = new Map<string, string>();
  const kept = new Set<string>();
  for (const group of findConflicts(facts.map((fact) => ({ ...asFact(fact), scope: fact.scope })))) {
    const keptBoth = decided.some((decision) => decision.chosen === null && group.factIds.every((id) => decision.members.has(id)));
    if (keptBoth) continue;
    const linked = group.factIds.map((id) => byId.get(id)!.conflict_id);
    // One open conflict per group: when a group splits in two, the second opens a conflict of its own.
    let conflict = [...new Set(linked)].filter((id): id is string => id !== null && open.has(id) && !kept.has(id)).sort()[0];
    if (!conflict) {
      const created = await db
        .from("fact_conflicts")
        .insert({ workspace_id: workspaceId, attribute: group.attribute, subject: group.subject.slice(0, 300) })
        .select("id")
        .single();
      if (created.error) throw new Error(`Could not open a conflict: ${created.error.message}`);
      conflict = created.data.id;
    } else {
      await db.from("fact_conflicts").update({ subject: group.subject.slice(0, 300) }).eq("id", conflict);
    }
    kept.add(conflict);
    for (const id of group.factIds) wanted.set(id, conflict);
  }

  const noLongerAgreed: string[] = [];
  for (const fact of facts) {
    const inConflict = wanted.has(fact.id);
    // Outside an open conflict, a fact links to the latest decision about it, as the record of why it was chosen or kept.
    const conflictId = wanted.get(fact.id) ?? decided.find((decision) => decision.members.has(fact.id))?.id ?? null;
    const status = checkStatus(fact.checks as FactChecks, inConflict);
    if (conflictId === fact.conflict_id && status === fact.check_status) continue;
    const saved = await saveIfUnchanged(db, workspaceId, fact, { conflict_id: conflictId, check_status: status });
    if (saved && fact.check_status === "agreed" && status !== "agreed" && fact.status === "extracted") noLongerAgreed.push(fact.id);
  }
  await recheckCitingPosts(db, workspaceId, noLongerAgreed);

  const stale = [...open].filter((id) => !kept.has(id));
  if (stale.length) {
    const { error } = await db.from("fact_conflicts").delete().in("id", stale).eq("workspace_id", workspaceId);
    if (error) throw new Error(`Could not close conflicts: ${error.message}`);
  }
}

export async function crosscheckFacts({ db, job }: JobContext) {
  const payload = Payload.parse(job.payload);
  if ("scope" in payload) return recomputeConflicts(db, job.workspace_id);
  return checkSource(db, job.workspace_id, payload.source, payload.after);
}
