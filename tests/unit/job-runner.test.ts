import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceClient } from "@/lib/db/service";
import type { Job, JobContext } from "@/lib/jobs/runner";

// Every job here runs this handler, so a test decides how long each takes.
let handle: (context: JobContext) => Promise<void> = async () => {};
vi.mock("@/lib/jobs/handlers", () => ({ handlers: new Proxy({}, { get: () => (context: JobContext) => handle(context) }) }));

const { runDueJobs } = await import("@/lib/jobs/runner");

const job = (id: string): Job => ({ id, type: "ingest_embed", payload: {}, attempts: 1, max_attempts: 5 }) as unknown as Job;

/** A database that hands out the queued jobs and records what was asked of it. */
function fakeDb(queue: Job[][]) {
  const calls: string[] = [];
  const done: string[] = [];
  const empty = { data: [], error: null };
  const chain: Record<string, unknown> = {};
  for (const name of ["select", "eq", "lte", "lt", "order", "limit", "update", "in"]) chain[name] = () => chain;
  chain.then = (resolve: (value: unknown) => void) => {
    calls.push("next due");
    resolve(empty);
  };
  const db = {
    rpc: async (name: string, args: { job?: string }) => {
      calls.push(name);
      if (name === "claim_jobs") return { data: queue.shift() ?? [], error: null };
      if (name === "finish_job") done.push(args.job!);
      return { data: null, error: null };
    },
    from: () => chain,
  } as unknown as ServiceClient;
  return { db, calls, done };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => (resolve = settle));
  return { promise, resolve };
}

beforeEach(() => {
  // Housekeeping has its own tests; here it is done already.
  (globalThis as { __jobRunner?: { housekeptAt: number } }).__jobRunner!.housekeptAt = Date.now();
});
afterEach(() => {
  handle = async () => {};
});

describe("the job runner", () => {
  it("ends an idle tick at once, without waiting for work", async () => {
    const { db, calls } = fakeDb([]);
    const started = Date.now();
    expect(await runDueJobs(5_000, db)).toEqual({ done: 0, retried: 0, failed: 0, waiting: 0 });
    expect(Date.now() - started).toBeLessThan(500);
    expect(calls).toEqual(["claim_jobs"]);
  });

  it("fills a free slot while a slow job runs, rather than waiting for the batch", async () => {
    const slow = deferred();
    const order: string[] = [];
    handle = async ({ job }) => {
      if (job.id === "slow") await slow.promise;
      order.push(job.id);
    };
    const { db, done } = fakeDb([[job("slow")], [job("fast")]]);
    const tick = runDueJobs(5_000, db);
    await vi.waitFor(() => expect(order).toEqual(["fast"]));
    slow.resolve();
    expect((await tick).done).toBe(2);
    expect(done).toEqual(["fast", "slow"]);
  });

  it("has a tick that starts beside a running one ask it to look again, and return at once", async () => {
    const first = deferred();
    handle = async ({ job }) => {
      if (job.id === "first") await first.promise;
    };
    const { db, calls, done } = fakeDb([[job("first")], [], [job("second")]]);
    const running = runDueJobs(60_000, db);
    await vi.waitFor(() => expect(calls.filter((call) => call === "claim_jobs")).toHaveLength(2));

    // Work queued by a server action: its tick hands it to the running one.
    const started = Date.now();
    expect(await runDueJobs(5_000, db)).toEqual({ done: 0, retried: 0, failed: 0, waiting: 0 });
    expect(Date.now() - started).toBeLessThan(100);
    await vi.waitFor(() => expect(done).toEqual(["second"]));

    first.resolve();
    expect((await running).done).toBe(2);
  });

  it("runs a tick of its own when the running one is about to stop claiming", async () => {
    const first = deferred();
    handle = async ({ job }) => {
      if (job.id === "first") await first.promise;
    };
    const { db, done } = fakeDb([[job("first")], [], [job("second")]]);
    // Ten seconds left to claim: too little to hand new work to.
    const running = runDueJobs(10_000, db);
    await vi.waitFor(() => expect(done).toEqual([]));
    expect((await runDueJobs(5_000, db)).done).toBe(1);
    expect(done).toEqual(["second"]);
    first.resolve();
    await running;
  });

  it("claims nothing new once its budget is spent, but finishes what it started", async () => {
    const slow = deferred();
    handle = async () => slow.promise;
    // "late" is queued only after the cutoff.
    const { db, calls, done } = fakeDb([[job("slow")], [], [job("late")]]);
    const tick = runDueJobs(50, db);
    await new Promise((resolve) => setTimeout(resolve, 120));
    slow.resolve();
    await tick;
    expect(done).toEqual(["slow"]);
    // Claimed once, and once more straight after (room in the batch): never after the cutoff.
    expect(calls.filter((call) => call === "claim_jobs")).toHaveLength(2);
  });
});
