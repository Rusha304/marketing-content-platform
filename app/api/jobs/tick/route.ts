import { after } from "next/server";
import { env } from "@/lib/env";
import { runDueJobs } from "@/lib/jobs/runner";
import { bearerMatches } from "@/lib/jobs/tick-auth";

export const dynamic = "force-dynamic";
// Vercel Hobby's limit. Each tick stops claiming new work after 120 seconds, so the steps it
// started end inside it.
export const maxDuration = 300;

/** Called every minute by the database scheduler, and after new work is queued. */
export async function POST(request: Request) {
  if (!bearerMatches(request.headers.get("authorization"), env().CRON_SECRET)) {
    return new Response(null, { status: 401 });
  }
  // Answer at once so the caller never waits; the work continues afterwards.
  after(async () => {
    try {
      const summary = await runDueJobs();
      if (summary.done + summary.failed + summary.retried + summary.waiting > 0) {
        console.log("Job runner:", JSON.stringify(summary));
      }
    } catch (error) {
      console.error("Job runner stopped:", error instanceof Error ? error.message : error);
    }
  });
  return new Response(null, { status: 202 });
}
