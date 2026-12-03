import { RetryLaterError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { anonClient, type Db, type TestUser } from "@/tests/rls/clients";

// Helpers for the demo seed (demo.seed.ts). Every Supabase call is checked and
// fails with a sentence saying what could not be done.

type Failure = { message: string; code?: string } | null;

function fail(what: string, error: NonNullable<Failure>): never {
  throw new Error(`Could not ${what}: ${error.message}${error.code ? ` (${error.code})` : ""}`);
}

/** The data of a Supabase result; throws when it failed or came back empty. */
export function must<T>(result: { data: T; error: Failure }, what: string): NonNullable<T> {
  if (result.error) fail(what, result.error);
  if (result.data === null || result.data === undefined) throw new Error(`Could not ${what}: nothing came back`);
  return result.data;
}

/** Throws when a Supabase call that returns nothing failed. */
export function check(result: { error: Failure }, what: string) {
  if (result.error) fail(what, result.error);
}

/** Finds an account by email, or null. */
async function findUser(service: Db, email: string) {
  const perPage = 200;
  for (let page = 1; ; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage });
    if (error) fail(`list users to find ${email}`, error);
    const found = data.users.find((user) => user.email?.toLowerCase() === email);
    if (found) return found;
    if (data.users.length < perPage) return null;
  }
}

/**
 * Creates the account, or resets the password of the one already there, and
 * signs it in. The email is confirmed, so it can sign in to the app at once.
 */
export async function ensureUser(service: Db, email: string, password: string): Promise<TestUser> {
  const existing = await findUser(service, email);
  let id: string;
  if (existing) {
    const updated = await service.auth.admin.updateUserById(existing.id, { password, email_confirm: true });
    if (updated.error) fail(`reset the password of ${email}`, updated.error);
    id = existing.id;
  } else {
    const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) fail(`create ${email}`, created.error);
    id = created.data.user.id;
  }
  const client = anonClient();
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) fail(`sign in as ${email}`, signedIn.error);
  return { id, email, client };
}

/** Workspaces these accounts own. */
export async function ownedWorkspaces(service: Db, users: string[]) {
  const rows = must(
    await service.from("workspace_members").select("workspace_id").in("user_id", users).eq("role", "owner"),
    "look up the demo accounts' workspaces",
  );
  return [...new Set(rows.map((row) => row.workspace_id))];
}

const BUCKETS = ["sources", "assets", "renders"] as const;

/** Removes every stored file under `prefix` (folders are listed with a null id). */
async function removeFolder(service: Db, bucket: string, prefix: string) {
  for (let round = 0; ; round++) {
    if (round === 50) throw new Error(`Could not empty ${bucket}/${prefix}: files keep coming back`);
    const listed = await service.storage.from(bucket).list(prefix, { limit: 1000 });
    if (listed.error) fail(`list ${bucket}/${prefix}`, listed.error);
    const files: string[] = [];
    for (const item of listed.data) {
      const path = `${prefix}/${item.name}`;
      if (item.id === null) await removeFolder(service, bucket, path);
      else files.push(path);
    }
    if (files.length === 0) return;
    const removed = await service.storage.from(bucket).remove(files);
    if (removed.error) fail(`remove files in ${bucket}/${prefix}`, removed.error);
  }
}

/** Deletes workspaces with their rows (by cascade) and their stored files. */
export async function deleteWorkspaces(service: Db, ids: string[]) {
  for (const ws of ids) {
    for (const bucket of BUCKETS) await removeFolder(service, bucket, ws);
  }
  if (ids.length) check(await service.from("workspaces").delete().in("id", ids), "delete the old demo workspace");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs this workspace's due jobs here, with the app's own handlers, until none
 * is queued or running. The dev server's job runner may take some of them
 * first; those are waited for.
 */
export async function drain(service: Db, ws: string, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let settled = false;
  while (!settled) {
    if (Date.now() >= deadline) throw new Error(`Jobs of workspace ${ws} did not finish within ${timeoutMs / 1000} s`);
    const due = must(
      await service
        .from("jobs")
        .select("*")
        .eq("workspace_id", ws)
        .in("status", ["queued", "running"])
        .lte("run_at", new Date().toISOString())
        .order("created_at"),
      "read the job queue",
    );
    if (due.length === 0) {
      settled = true;
      continue;
    }
    const queued = due.filter((job) => job.status === "queued");
    if (queued.length === 0) {
      await sleep(500);
      continue;
    }
    for (const job of queued) {
      const claimed = must(
        await service
          .from("jobs")
          .update({ status: "running", locked_at: new Date().toISOString(), attempts: job.attempts + 1 })
          .eq("id", job.id)
          .eq("status", "queued")
          .select("*"),
        `claim the ${job.type} job`,
      );
      const mine = claimed[0];
      if (!mine) continue;
      try {
        await handlers[mine.type]({ db: service, job: mine as Job });
      } catch (error) {
        if (error instanceof RetryLaterError) {
          // Held on purpose (drafting waits for the facts' checks): due again at once here, where nothing else runs.
          check(
            await service.from("jobs").update({ status: "queued", locked_at: null, attempts: job.attempts }).eq("id", mine.id),
            `hold the ${mine.type} job`,
          );
          continue;
        }
        const reason = error instanceof Error ? error.message : String(error);
        await service
          .from("jobs")
          .update({ status: "failed", locked_at: null, last_error: reason.slice(0, 1000), finished_at: new Date().toISOString() })
          .eq("id", mine.id);
        throw new Error(`The ${mine.type} job failed: ${reason}`);
      }
      check(await service.rpc("finish_job", { job: mine.id }), `finish the ${mine.type} job`);
    }
  }

  const failed = must(
    await service.from("jobs").select("type, last_error").eq("workspace_id", ws).eq("status", "failed"),
    "read failed jobs",
  );
  if (failed.length) {
    throw new Error(`Jobs failed: ${failed.map((job) => `${job.type} (${job.last_error ?? "no reason"})`).join("; ")}`);
  }
}

/**
 * `hour`:00 in Seoul, `days` days after today's date in Seoul. Seoul keeps
 * UTC+9 all year, with no daylight saving.
 */
export function seoulAt(days: number, hour: number, now = new Date()) {
  const seoul = new Date(now.getTime() + 9 * 3_600_000);
  return new Date(Date.UTC(seoul.getUTCFullYear(), seoul.getUTCMonth(), seoul.getUTCDate() + days, hour - 9));
}
