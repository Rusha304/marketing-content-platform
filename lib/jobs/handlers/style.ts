import { mockStyleProfile } from "@/lib/ai/mock";
import { STYLE_PROFILE_INSTRUCTIONS, untrusted } from "@/lib/ai/prompts";
import { runTask } from "@/lib/ai/router";
import { StyleProfile } from "@/lib/ai/schemas";
import type { JobContext } from "@/lib/jobs/runner";
import { loadSource, setSource, SourcePayload } from "@/lib/jobs/handlers/shared";

const SAMPLE_CHUNKS = 12;

/** Rebuilds the workspace's tone and visual profile from all its style references. */
export async function ingestStyle({ db, job }: JobContext) {
  const { source_id } = SourcePayload.parse(job.payload);
  const source = await loadSource(db, job.workspace_id, source_id);
  if (!source) return;
  // A campaign's own file (or one waiting for its campaign) is never the workspace's style.
  if (!source.business) {
    await setSource(db, source, { status: "ready" });
    return;
  }

  const { data: references } = await db
    .from("sources")
    .select("id")
    .eq("workspace_id", source.workspace_id)
    .eq("role", "style_reference")
    .eq("business", true)
    .in("status", ["processing", "ready"]);
  // The source being processed always counts, whatever status it shows.
  const ids = [...new Set([source.id, ...(references ?? []).map((row) => row.id)])];

  const { data: chunks, error } = await db
    .from("source_chunks")
    .select("content")
    .in("source_id", ids)
    .eq("quarantined", false)
    .order("ordinal")
    .limit(SAMPLE_CHUNKS);
  if (error) throw new Error(`Could not read style material: ${error.message}`);
  const texts = (chunks ?? []).map((chunk) => chunk.content);

  const profile = await runTask(
    {
      task: "style_profile",
      workspaceId: source.workspace_id,
      schema: StyleProfile,
      instructions: STYLE_PROFILE_INSTRUCTIONS,
      messages: [{ role: "user", content: texts.map((text, i) => untrusted(`sample ${i + 1}`, text)).join("\n\n") }],
      media: "none",
      cacheInput: texts,
      mock: () => mockStyleProfile(texts),
    },
    { db },
  );

  const saved = await db.from("style_profiles").upsert(
    { workspace_id: source.workspace_id, source_ids: ids, tone: profile.tone, visual: profile.visual },
    { onConflict: "workspace_id" },
  );
  if (saved.error) throw new Error(`Could not save the style profile: ${saved.error.message}`);
  await setSource(db, source, { status: "ready" });
  // The brand's look is read again with the new reference in it.
  await db.rpc("enqueue_job", { ws: source.workspace_id, job: "analyze_brand", job_payload: {}, key: `analyze_brand:${source.workspace_id}` });
}
