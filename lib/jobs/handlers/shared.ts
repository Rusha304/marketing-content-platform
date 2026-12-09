import { z } from "zod";
import type { ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";

export type Source = Database["public"]["Tables"]["sources"]["Row"];

export const SourcePayload = z.object({ source_id: z.uuid() });
export const CursorPayload = SourcePayload.extend({ after: z.number().int().min(-1) });

/**
 * The job's source, always looked up inside the job's own workspace. A source
 * that was waiting for an AI model shows as processing again once its job runs.
 */
export async function loadSource(db: ServiceClient, workspaceId: string, sourceId: string): Promise<Source | null> {
  const { data, error } = await db
    .from("sources")
    .select("*")
    .eq("id", sourceId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the source: ${error.message}`);
  if (data?.status === "needs_model") {
    await db.from("sources").update({ status: "processing", error: null, error_code: null }).eq("id", data.id);
    return { ...data, status: "processing", error: null, error_code: null };
  }
  return data;
}

export async function setSource(db: ServiceClient, source: Source, change: Partial<Omit<Source, "business">>) {
  const { error } = await db.from("sources").update(change).eq("id", source.id).eq("workspace_id", source.workspace_id);
  if (error) throw new Error(`Could not update the source: ${error.message}`);
}

export async function enqueue(
  db: ServiceClient,
  source: Source,
  job: Database["public"]["Enums"]["job_type"],
  payload: Record<string, unknown>,
  key: string,
) {
  const { error } = await db.rpc("enqueue_job", {
    ws: source.workspace_id,
    job,
    job_payload: payload as never,
    key,
  });
  if (error) throw new Error(`Could not queue ${job}: ${error.message}`);
}

/** Next step once chunks exist, or done for material that is only for designs. */
export async function afterChunks(db: ServiceClient, source: Source) {
  await enqueue(db, source, "ingest_embed", { source_id: source.id }, `ingest_embed:${source.id}`);
}
