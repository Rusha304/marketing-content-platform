import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError, embedMany, RetryError, type EmbeddingModel } from "ai";
import { mockEmbedding } from "@/lib/ai/mock";
import type { ServiceClient } from "@/lib/db/service";
import { env } from "@/lib/env";
import { WaitForModelError } from "@/lib/jobs/errors";

/** Fixed by the source_chunks.embedding column. Changing it means re-embedding everything. */
export const EMBEDDING_DIMENSIONS = 768;

export interface EmbedDeps {
  db: ServiceClient;
  model?: EmbeddingModel;
  mockMode?: boolean;
}

/** A search query in the form the embedding model expects. */
export function queryInput(text: string) {
  return `task: search result | query: ${text}`;
}

/** Chunk text in the form the embedding model expects for stored documents. */
export function documentInput(title: string, text: string) {
  return `title: ${title || "none"} | text: ${text}`;
}

export async function embedTexts(texts: string[], workspaceId: string, deps: EmbedDeps): Promise<number[][]> {
  const e = env();
  if (deps.mockMode ?? e.AI_MOCK) {
    return texts.map((text) => mockEmbedding(text, EMBEDDING_DIMENSIONS));
  }
  if (e.EMBEDDING_DIM && e.EMBEDDING_DIM !== EMBEDDING_DIMENSIONS) {
    throw new Error(`EMBEDDING_DIM is ${e.EMBEDDING_DIM}, but the database stores ${EMBEDDING_DIMENSIONS}`);
  }
  const modelId = e.EMBEDDING_MODEL ?? "gemini-embedding-2";
  if (!deps.model && !e.GOOGLE_GENERATIVE_AI_API_KEY) {
    throw new WaitForModelError("No embedding provider is set up", 6 * 60 * 60);
  }
  const model = deps.model ?? createGoogleGenerativeAI({ apiKey: e.GOOGLE_GENERATIVE_AI_API_KEY }).embedding(modelId);

  const started = Date.now();
  try {
    const { embeddings } = await embedMany({
      model,
      values: texts,
      dimensions: EMBEDDING_DIMENSIONS,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30_000),
    });
    await deps.db.from("ai_calls").insert({
      workspace_id: workspaceId,
      task: "embed",
      provider: "google",
      model: modelId,
      status: "ok",
      latency_ms: Date.now() - started,
    });
    for (const vector of embeddings) {
      if (vector.length !== EMBEDDING_DIMENSIONS) {
        throw new Error(`The embedding model returned ${vector.length} dimensions, not ${EMBEDDING_DIMENSIONS}`);
      }
    }
    return embeddings;
  } catch (error) {
    const cause = RetryError.isInstance(error) ? error.lastError : error;
    // Only a rate limit waits without spending an attempt.
    const transient = APICallError.isInstance(cause) && cause.statusCode === 429;
    await deps.db.from("ai_calls").insert({
      workspace_id: workspaceId,
      task: "embed",
      provider: "google",
      model: modelId,
      status: transient ? "rate_limited" : "error",
      latency_ms: Date.now() - started,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
    });
    if (transient) throw new WaitForModelError("The embedding model is busy or out of quota", 15 * 60);
    throw error;
  }
}
