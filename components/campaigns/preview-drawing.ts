/**
 * How the open campaign page keeps at drawing a post for the AI review, and
 * what it tells the person when it cannot. Kept apart from the drafter (no
 * React, no canvas) so the progress panel can read it and tests can run it.
 */

/**
 * One try at drawing a post.
 * - busy: another page holds the post, or it no longer needs drawing. Not
 *   this page's failure, so it is only looked at again.
 * - failed: no claim; the connection or the server let it down.
 * - failed_claimed: this page claimed the post, then drawing, uploading or
 *   handing it over failed. The page's own claim then holds the post until it
 *   lapses (45 s), and every look meanwhile comes back busy, so far fewer of
 *   these are allowed before giving up.
 */
export type DrawOutcome = "done" | "busy" | "failed" | "failed_claimed";

export interface DrawLoop {
  attempt: () => Promise<DrawOutcome>;
  /** Whether the page still shows the post; looked at between tries, never halfway through one. */
  wanted: () => boolean;
  /** Whether the browser is online: tries are not spent while it is not. */
  online: () => boolean;
  /** Waits before the next look. */
  pause: () => Promise<void>;
  /** Failed tries without a claim before the page stops and says so. */
  maxFailures: number;
  /** Failed tries after a claim before the page stops and says so. */
  maxClaimedFailures: number;
}

/** Tries until the post is drawn, the page no longer shows it, or it has failed too often. */
export async function drawUntilSettled({
  attempt,
  wanted,
  online,
  pause,
  maxFailures,
  maxClaimedFailures,
}: DrawLoop): Promise<"done" | "left" | "gave_up"> {
  let failures = 0;
  let claimedFailures = 0;
  while (wanted()) {
    if (!online()) {
      await pause();
      continue;
    }
    const outcome = await attempt();
    if (outcome === "done") return "done";
    if (outcome === "failed" && ++failures >= maxFailures) return "gave_up";
    if (outcome === "failed_claimed" && ++claimedFailures >= maxClaimedFailures) return "gave_up";
    await pause();
  }
  return "left";
}

/** Drawings this page gave up on, by drawing key (`post:revision:round`), each with a way to start again. */
export type DrawFailures = ReadonlyMap<string, () => void>;

let failures: DrawFailures = new Map();
const listeners = new Set<() => void>();
const NONE: DrawFailures = new Map();

/** Records that a drawing gave up (with its retry), or clears it. */
export function setDrawFailure(key: string, retry: (() => void) | null) {
  if (!retry && !failures.has(key)) return;
  const next = new Map(failures);
  if (retry) next.set(key, retry);
  else next.delete(key);
  failures = next;
  for (const listener of listeners) listener();
}

export function hasDrawFailure(key: string): boolean {
  return failures.has(key);
}

/** For useSyncExternalStore: a new map on every change, the same one otherwise. */
export function subscribeDrawFailures(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const drawFailures = (): DrawFailures => failures;
/** The server draws nothing, so nothing has failed there. */
export const noDrawFailures = (): DrawFailures => NONE;

/** The post a drawing key belongs to. */
export const postOfDrawing = (key: string) => key.split(":")[0] ?? key;
