import "server-only";
import { after } from "next/server";
import { env } from "@/lib/env";

/**
 * Starts the job runner once, after the current response, so new work does not
 * wait for the next scheduled tick. The scheduled tick still catches anything
 * this misses.
 */
export function kickJobRunner() {
  const { CRON_SECRET, APP_URL } = env();
  if (!CRON_SECRET) return;
  after(async () => {
    try {
      await fetch(new URL("/api/jobs/tick", APP_URL), {
        method: "POST",
        headers: { authorization: `Bearer ${CRON_SECRET}` },
        signal: AbortSignal.timeout(5000),
      });
    } catch (error) {
      console.error("Could not start the job runner:", error instanceof Error ? error.message : error);
    }
  });
}
