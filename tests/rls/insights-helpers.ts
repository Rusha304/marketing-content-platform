import { documentInput, EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { mockEmbedding } from "@/lib/ai/mock";
import type { Database } from "@/lib/db/types";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { serviceClient, type TestUser } from "./clients";

/** Helpers shared by the content-type, analytics and strategy tests. */

const db = serviceClient();

type Seed = { attribute: string; subject: string; value_text: string; value_number?: number; currency?: string; value_date?: string };

export const SPRING: Seed[] = [
  { attribute: "price", subject: "Starter plan", value_text: "$39 per month", value_number: 39, currency: "USD" },
  { attribute: "discount", subject: "Spring offer", value_text: "20% off", value_number: 20 },
  { attribute: "promo_end_date", subject: "Spring offer", value_text: "March 31, 2027", value_date: "2027-03-31" },
  { attribute: "terms", subject: "Spring offer", value_text: "New customers only" },
  { attribute: "contact", subject: "Shop", value_text: "hello@example.test" },
];

/** A ready fact source with one embedded chunk and the given facts. */
export async function factSource(ws: string, facts: Seed[] = SPRING) {
  const text = facts.map((fact) => `${fact.subject}: ${fact.value_text}`).join("\n");
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title: "Spring flyer", status: "ready" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const chunk = await db
    .from("source_chunks")
    .insert({
      workspace_id: ws,
      source_id: source.data.id,
      ordinal: 0,
      content: text,
      embedding: JSON.stringify(mockEmbedding(documentInput("Spring flyer", text), EMBEDDING_DIMENSIONS)),
    })
    .select("id")
    .single();
  if (chunk.error) throw chunk.error;
  const inserted = await db.from("facts").insert(
    facts.map((fact) => ({ workspace_id: ws, source_id: source.data.id, chunk_id: chunk.data.id, ...fact }) as never),
  );
  if (inserted.error) throw inserted.error;
  return source.data.id;
}

/** Runs this workspace's due jobs here, in order, until none are left (jobs queued for later are left alone). */
export async function drain(ws: string, types?: Database["public"]["Enums"]["job_type"][]) {
  // With an app server up, the stack's own job runner may claim a job first:
  // wait (up to 10 s) for one it is running rather than returning half way through.
  const waitUntil = Date.now() + 10_000;
  for (let round = 0; round < 60; ) {
    // A second's grace: the database's clock can run a little ahead of this one, so a job queued "now" is due.
    let query = db
      .from("jobs")
      .select("*")
      .eq("workspace_id", ws)
      .eq("status", "queued")
      .lte("run_at", new Date(Date.now() + 1000).toISOString())
      .order("created_at");
    if (types) query = query.in("type", types);
    const { data: jobs } = await query;
    if (!jobs?.length) {
      let running = db.from("jobs").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("status", "running");
      if (types) running = running.in("type", types);
      if (!(await running).count || Date.now() > waitUntil) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    round++;
    for (const job of jobs) {
      const claimed = await db
        .from("jobs")
        .update({ status: "running", locked_at: new Date().toISOString(), attempts: job.attempts + 1 })
        .eq("id", job.id)
        .eq("status", "queued")
        .select("*");
      if (!claimed.data?.length) continue;
      await handlers[job.type]({ db, job: claimed.data[0] as Job });
      await db.rpc("finish_job", { job: job.id });
    }
  }
  throw new Error("Jobs kept coming");
}

export async function createCampaign(user: TestUser, ws: string, sources: string[], extra: Record<string, unknown> = {}) {
  const { data, error } = await user.client.rpc("create_campaign", {
    ws,
    campaign_name: "Spring launch",
    campaign_audience: "Studio owners in Seoul",
    campaign_objective: "promotion",
    campaign_objective_details: "",
    campaign_languages: ["en", "ko"],
    campaign_channels: ["bluesky", "instagram"],
    campaign_action: "learn_more",
    campaign_link: "https://example.test/spring",
    campaign_message: "Start your studio's website this spring",
    source_ids: sources,
    ...extra,
  } as never);
  if (error) throw error;
  return data as string;
}
