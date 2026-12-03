import { mockExtractFacts } from "@/lib/ai/mock";
import { EXTRACT_FACTS_INSTRUCTIONS, extractFactsPrompt } from "@/lib/ai/prompts";
import { runTask } from "@/lib/ai/router";
import { ExtractedFacts } from "@/lib/ai/schemas";
import { limits } from "@/lib/config";
import type { JobContext } from "@/lib/jobs/runner";
import { queueSourceCheck } from "@/lib/jobs/handlers/crosscheck";
import { CursorPayload, enqueue, loadSource, setSource } from "@/lib/jobs/handlers/shared";

/** Extracts facts from the next batch of chunks after `after`, one batch per job. */
export async function ingestFacts({ db, job }: JobContext) {
  const { source_id, after } = CursorPayload.parse(job.payload);
  const source = await loadSource(db, job.workspace_id, source_id);
  if (!source) return;

  if (after === -1) {
    // A fresh pass replaces earlier unreviewed facts; reviewed ones stay.
    const cleared = await db.from("facts").delete().eq("source_id", source.id).eq("status", "extracted");
    if (cleared.error) throw new Error(`Could not clear old facts: ${cleared.error.message}`);
  }

  const { data: chunks, error } = await db
    .from("source_chunks")
    .select("id, ordinal, page, content")
    .eq("source_id", source.id)
    .eq("quarantined", false)
    .gt("ordinal", after)
    .order("ordinal")
    .limit(limits.ingest.factBatchChunks);
  if (error) throw new Error(`Could not read chunks: ${error.message}`);
  if (chunks.length === 0) {
    await setSource(db, source, { status: "ready" });
    // Every fact is then checked a second way, apart from the source's own steps.
    await queueSourceCheck(db, source.workspace_id, source.id);
    return;
  }

  const { facts } = await runTask(
    {
      task: "extract_facts",
      workspaceId: source.workspace_id,
      schema: ExtractedFacts,
      instructions: EXTRACT_FACTS_INSTRUCTIONS,
      messages: [{ role: "user", content: extractFactsPrompt(chunks) }],
      media: "none",
      cacheInput: chunks.map((chunk) => [chunk.ordinal, chunk.content]),
      mock: () => ({ facts: mockExtractFacts(chunks) }),
    },
    { db },
  );

  // Only facts that point at a chunk in this batch are kept, so every fact
  // can show where it came from.
  const byOrdinal = new Map(chunks.map((chunk) => [chunk.ordinal, chunk]));
  const rows = facts.flatMap((fact) => {
    const chunk = byOrdinal.get(fact.chunkOrdinal);
    if (!chunk) return [];
    return [
      {
        workspace_id: source.workspace_id,
        source_id: source.id,
        chunk_id: chunk.id,
        page: chunk.page,
        subject: fact.subject.slice(0, 300),
        attribute: fact.attribute,
        value_text: fact.valueText.slice(0, 2000),
        value_number: fact.valueNumber,
        currency: fact.currency,
        value_date: fact.valueDate,
        confidence: fact.confidence,
      },
    ];
  });
  // A later pass over the same text must not add a second copy of a fact
  // someone already confirmed, rejected or corrected. A corrected fact is
  // recognised by what the model first read, not by the correction.
  const reviewed = await db
    .from("facts")
    .select("extracted_subject, attribute, extracted_value_text")
    .eq("source_id", source.id)
    .neq("status", "extracted");
  if (reviewed.error) throw new Error(`Could not read reviewed facts: ${reviewed.error.message}`);
  const seen = new Set(
    reviewed.data.map((f) => `${f.extracted_subject}\u0000${f.attribute}\u0000${f.extracted_value_text}`),
  );
  const fresh = rows.filter((row) => !seen.has(`${row.subject}\u0000${row.attribute}\u0000${row.value_text}`));

  if (fresh.length > 0) {
    // Remove what an interrupted run of this same batch may have left.
    await db
      .from("facts")
      .delete()
      .eq("source_id", source.id)
      .eq("status", "extracted")
      .in("chunk_id", chunks.map((chunk) => chunk.id));
    const inserted = await db.from("facts").insert(fresh);
    if (inserted.error) throw new Error(`Could not save facts: ${inserted.error.message}`);
  }

  const last = chunks.at(-1)!.ordinal;
  await enqueue(db, source, "ingest_facts", { source_id: source.id, after: last }, `ingest_facts:${source.id}:${last}`);
}
