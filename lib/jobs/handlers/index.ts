import type { Database } from "@/lib/db/types";
import { ingestEmbed } from "@/lib/jobs/handlers/embed";
import { ingestExtract } from "@/lib/jobs/handlers/extract";
import { ingestFacts } from "@/lib/jobs/handlers/facts";
import { ingestStyle } from "@/lib/jobs/handlers/style";
import type { JobContext } from "@/lib/jobs/runner";

type JobType = Database["public"]["Enums"]["job_type"];
export type JobHandler = (context: JobContext) => Promise<void>;

export const handlers: Record<JobType, JobHandler> = {
  ingest_extract: ingestExtract,
  ingest_embed: ingestEmbed,
  ingest_facts: ingestFacts,
  ingest_style: ingestStyle,
};
