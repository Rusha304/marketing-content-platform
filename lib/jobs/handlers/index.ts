import type { Database } from "@/lib/db/types";
import type { JobContext } from "@/lib/jobs/runner";

type JobType = Database["public"]["Enums"]["job_type"];
export type JobHandler = (context: JobContext) => Promise<void>;

async function notYet({ job }: JobContext): Promise<void> {
  throw new Error(`No handler for ${job.type} yet`);
}

export const handlers: Record<JobType, JobHandler> = {
  ingest_extract: notYet,
  ingest_embed: notYet,
  ingest_facts: notYet,
  ingest_style: notYet,
};
