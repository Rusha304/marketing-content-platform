import { documentInput, embedTexts } from "@/lib/ai/embed";
import { limits } from "@/lib/config";
import type { JobContext } from "@/lib/jobs/runner";
import { enqueue, loadSource, setSource, SourcePayload } from "@/lib/jobs/handlers/shared";

const STEP_BUDGET_MS = 40_000;

/** Embeds chunks that have no vector yet, in batches, then starts the next step. */
export async function ingestEmbed({ db, job }: JobContext) {
  const { source_id } = SourcePayload.parse(job.payload);
  const source = await loadSource(db, job.workspace_id, source_id);
  if (!source) return;

  const started = Date.now();
  for (;;) {
    const { data: chunks, error } = await db
      .from("source_chunks")
      .select("id, content")
      .eq("source_id", source.id)
      .is("embedding", null)
      .order("ordinal")
      .limit(limits.ingest.embedBatch);
    if (error) throw new Error(`Could not read chunks: ${error.message}`);
    if (chunks.length === 0) break;

    const vectors = await embedTexts(
      chunks.map((chunk) => documentInput(source.title, chunk.content)),
      source.workspace_id,
      { db },
    );
    for (const [index, chunk] of chunks.entries()) {
      const update = await db
        .from("source_chunks")
        .update({ embedding: JSON.stringify(vectors[index]) })
        .eq("id", chunk.id);
      if (update.error) throw new Error(`Could not save an embedding: ${update.error.message}`);
    }
    if (Date.now() - started > STEP_BUDGET_MS) {
      // Hand the rest to a fresh job so each step stays short.
      await enqueue(db, source, "ingest_embed", { source_id: source.id }, `ingest_embed:${source.id}:${Date.now()}`);
      return;
    }
  }

  switch (source.role) {
    case "fact_source":
      await enqueue(db, source, "ingest_facts", { source_id: source.id, after: -1 }, `ingest_facts:${source.id}:-1`);
      return;
    case "style_reference":
      await enqueue(db, source, "ingest_style", { source_id: source.id }, `ingest_style:${source.id}`);
      return;
    case "asset_only":
      await setSource(db, source, { status: "ready" });
  }
}
