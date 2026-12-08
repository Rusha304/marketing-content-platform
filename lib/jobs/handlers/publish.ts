import { z } from "zod";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { composeText } from "@/lib/channels/limits";
import type { AccountTokens, ChannelAdapter, ProviderState, PublishInput, PublishResult, SocialAccount } from "@/lib/channels/adapter";
import { AccountGoneError, ReconnectError } from "@/lib/channels/adapter";
import { adapterFor } from "@/lib/channels/registry";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { composeScene, frameKinds } from "@/lib/design/compose";
import { renderUrl } from "@/lib/publishing/render-url";
import { RetryLaterError } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";
import { readSnapshot, snapshotDesign, snapshotInputs } from "@/lib/review/snapshot";
import { decrypt, encrypt } from "@/lib/security/crypto";
import { publicFetch } from "@/lib/security/ssrf";

type Scheduled = Database["public"]["Tables"]["scheduled_posts"]["Row"];
type AccountRow = Database["public"]["Tables"]["social_accounts"]["Row"];
type NotificationKind = Database["public"]["Enums"]["notification_kind"];

/** Tries at most this many times; then the post fails with its last error and a Retry button. */
export const MAX_PUBLISH_ATTEMPTS = 5;
/** 1, 5 and 15 minutes, then 15 again. */
export function publishBackoff(attempt: number): number {
  return [60, 300, 900][attempt - 1] ?? 900;
}

let testAdapters: Partial<Record<string, ChannelAdapter>> | undefined;
let testFetch: typeof fetch | undefined;
/** Tests swap in their own adapters or network. */
export function setPublishDepsForTests(deps: { adapters?: Partial<Record<string, ChannelAdapter>>; fetch?: typeof fetch }) {
  testAdapters = deps.adapters;
  testFetch = deps.fetch;
}

const Payload = z.object({ scheduled_post_id: z.uuid() });

async function notify(db: ServiceClient, row: Scheduled, kind: NotificationKind, campaign: string | null) {
  if (!row.created_by) return;
  await db.from("notifications").insert({
    workspace_id: row.workspace_id,
    user_id: row.created_by,
    kind,
    post_variant_id: row.post_variant_id,
    campaign_id: campaign,
  });
}

async function update(db: ServiceClient, id: string, values: Partial<Scheduled>) {
  const { error } = await db.from("scheduled_posts").update({ ...values, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`Could not update the scheduled post: ${error.message}`);
}

/** Decrypts the account's tokens: only the job runner ever does. */
export function accountFrom(row: AccountRow): SocialAccount {
  if (!row.access_token_enc) throw new ReconnectError("The account has no token.");
  return {
    id: row.id,
    provider: row.provider,
    externalId: row.external_id,
    displayName: row.display_name,
    handle: row.handle,
    meta: (row.meta ?? {}) as Record<string, unknown>,
    tokens: {
      accessToken: decrypt(row.access_token_enc),
      refreshToken: row.refresh_token_enc ? decrypt(row.refresh_token_enc) : null,
      expiresAt: row.expires_at ? new Date(row.expires_at) : null,
      refreshExpiresAt: row.refresh_expires_at ? new Date(row.refresh_expires_at) : null,
    },
  };
}

/**
 * Stores renewed tokens, only while the account is still connected: a
 * disconnect that lands during a renewal is never undone, and neither its
 * tokens nor a Bluesky app password are written back.
 */
export async function saveTokens(db: ServiceClient, account: string, tokens: AccountTokens) {
  const { data, error } = await db
    .from("social_accounts")
    .update({
      access_token_enc: encrypt(tokens.accessToken),
      refresh_token_enc: tokens.refreshToken ? encrypt(tokens.refreshToken) : null,
      expires_at: tokens.expiresAt?.toISOString() ?? null,
      refresh_expires_at: tokens.refreshExpiresAt?.toISOString() ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", account)
    .eq("status", "active")
    .select("id");
  if (error) throw new Error(`Could not save the tokens: ${error.message}`);
  if (!data.length) throw new AccountGoneError();
}

/** Codes with which a platform says it no longer accepts the account's sign-in. */
const RECONNECT_CODES = new Set(["reconnect", "auth", "permission"]);

async function readRow(db: ServiceClient, id: string, workspace: string): Promise<Scheduled | null> {
  const loaded = await db.from("scheduled_posts").select("*").eq("id", id).eq("workspace_id", workspace).maybeSingle();
  if (loaded.error) throw new Error(`Could not read the scheduled post: ${loaded.error.message}`);
  return loaded.data;
}

/** Seconds until the row is due, at least five. */
function untilDue(row: Scheduled): number {
  return Math.max(5, Math.ceil((Date.parse(row.scheduled_at) - Date.now()) / 1000));
}

/**
 * Publishes one scheduled post: one code path for "publish now" and a
 * scheduled time. The row is claimed (set to "publishing") before anything is
 * read or sent, so a cancel, reopen, disconnect or move either lands first and
 * wins, or is refused. (A removal Meta asks for is not refused: the post
 * already going out finishes, but renewed tokens are never stored again.) Whatever goes wrong after that, the row ends up
 * waiting for a retry, failed, or (if the final request may have gone out)
 * needing a person to check: never stuck.
 */
export async function publishPost({ db, job }: JobContext) {
  const { scheduled_post_id: id } = Payload.parse(job.payload);
  const current = await readRow(db, id, job.workspace_id);
  if (!current || !["scheduled", "publishing"].includes(current.status)) return;
  const claim = await db.rpc("begin_publish", { scheduled: id }).maybeSingle();
  if (claim.error) throw new Error(`Could not claim the scheduled post: ${claim.error.message}`);
  const row = claim.data;
  if (!row) {
    // Moved to a later time while this job waited to start: run again then.
    const moved = await readRow(db, id, job.workspace_id);
    if (moved?.status === "scheduled") throw new RetryLaterError("Moved to a later time", untilDue(moved));
    return;
  }
  await db.rpc("sync_post_status", { post: row.post_variant_id });
  try {
    await publishClaimed(db, row);
  } catch (error) {
    if (error instanceof RetryLaterError) throw error;
    await afterUnexpected(db, row, error);
  }
}

/** Ends the row after an error nothing else handled, by what was saved last. */
async function afterUnexpected(db: ServiceClient, row: Scheduled, error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  const latest = await readRow(db, row.id, row.workspace_id);
  if (!latest || latest.status !== "publishing") return;
  const state = (latest.provider_state ?? {}) as ProviderState;
  const campaign = (await db.from("post_variants").select("campaign_id").eq("id", row.post_variant_id).single()).data?.campaign_id ?? null;
  const end = async (status: "failed" | "needs_attention", kind: NotificationKind) => {
    await update(db, row.id, { status, last_error: message, error_code: status === "needs_attention" ? "needs_attention" : "unexpected" });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    await notify(db, row, kind, campaign);
  };
  if (state.finalSent) {
    // The final request may have gone out. Another run asks the adapter, which can still prove
    // it from what it saved (a post id, a record key); a person checks only when tries run out.
    if (row.attempts < MAX_PUBLISH_ATTEMPTS) {
      await update(db, row.id, { last_error: message, error_code: "unexpected" });
      throw new RetryLaterError(message, publishBackoff(row.attempts));
    }
    return end("needs_attention", "needs_attention");
  }
  if (row.attempts < MAX_PUBLISH_ATTEMPTS) {
    await update(db, row.id, { status: "scheduled", last_error: message, error_code: "unexpected" });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    throw new RetryLaterError(message, publishBackoff(row.attempts));
  }
  return end("failed", "publish_failed");
}

/**
 * Asks the adapter, with no token and no network, whether what an earlier run
 * saved proves the post went out (Instagram's media id, Facebook's post id,
 * LinkedIn's post URN). Returns the published result, or null.
 */
async function resumeOffline(adapter: ChannelAdapter, row: AccountRow, input: PublishInput, state: ProviderState) {
  const offline: typeof fetch = async () => {
    throw new Error("The account is not connected.");
  };
  const account: SocialAccount = {
    id: row.id,
    provider: row.provider,
    externalId: row.external_id,
    displayName: row.display_name,
    handle: row.handle,
    meta: (row.meta ?? {}) as Record<string, unknown>,
    tokens: { accessToken: "", refreshToken: null, expiresAt: null },
  };
  try {
    const result = await adapter.publish(account, input, state, {
      fetch: offline,
      checkpoint: async () => {},
      saveTokens: async () => {
        throw new AccountGoneError();
      },
    });
    return result.status === "published" ? result : null;
  } catch {
    return null;
  }
}

/** Publishes a row this run has claimed. `row.attempts` already counts this attempt. */
async function publishClaimed(db: ServiceClient, row: Scheduled) {
  const id = row.id;
  const post = await db.from("post_variants").select("id, campaign_id, approved_version_id, channel").eq("id", row.post_variant_id).single();
  if (post.error) throw new Error(`Could not read the post: ${post.error.message}`);
  const campaign = post.data.campaign_id;
  let state = (row.provider_state ?? {}) as ProviderState;

  const fail = async (message: string, code: string, kind: NotificationKind = "publish_failed", status: "failed" | "needs_attention" = "failed") => {
    await update(db, id, { status, last_error: message.slice(0, 1000), error_code: code, provider_state: state as NonNullable<Json> });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    await notify(db, row, kind, campaign);
  };
  // After the final request went out, nobody can tell whether it posted.
  const mayBeLive = (detail: string) =>
    fail(`The post may have been published: ${detail}`, "needs_attention", "needs_attention", "needs_attention");

  if (post.data.approved_version_id !== row.post_version_id) {
    await fail("This version is no longer the approved one.", "not_approved");
    return;
  }

  const version = await db.from("post_versions").select("snapshot").eq("id", row.post_version_id).single();
  const snapshot = version.data ? readSnapshot(version.data.snapshot) : null;
  if (!snapshot) {
    await fail("The approved version could not be read.", "snapshot");
    return;
  }
  const ratio = CHANNEL_IMAGES[snapshot.post.channel].ratios[0] ?? "1:1";
  const doc = snapshotDesign(snapshot);
  const inputs = snapshotInputs(snapshot, (field) => field, false);
  const slides = frameKinds(doc, inputs).length;
  const rendered = await db
    .from("rendered_assets")
    .select("slide_index, storage_path, width, height")
    .eq("post_version_id", row.post_version_id)
    .eq("ratio", ratio)
    .order("slide_index");
  if (rendered.error) throw new Error(`Could not read the images: ${rendered.error.message}`);
  if ((rendered.data ?? []).length < slides) {
    await fail("This version's images have not been exported. Open the post, export its images, then try again.", "images_missing");
    return;
  }

  // The AI review's description of the graphic, as the approved version froze it, goes with the first
  // image. A version from before descriptions were frozen has its headline instead, never today's text.
  const altText = snapshot.post.alt_text?.trim() || null;
  const adapter = adapterFor(snapshot.post.channel, testAdapters);
  const input: PublishInput = {
    channel: snapshot.post.channel,
    language: snapshot.post.language,
    text: composeText({ caption: snapshot.post.caption, hashtags: snapshot.post.hashtags, link: snapshot.post.link }),
    caption: snapshot.post.caption,
    hashtags: snapshot.post.hashtags,
    link: snapshot.post.link,
    aiGenerated: row.ai_generated,
    images: (rendered.data ?? []).slice(0, slides).map((image, index) => ({
      url: renderUrl(image.storage_path),
      bytes: async () => {
        const file = await db.storage.from("renders").download(image.storage_path);
        if (file.error || !file.data) throw new Error("The image could not be read.");
        return new Uint8Array(await file.data.arrayBuffer());
      },
      mime: "image/jpeg",
      width: image.width,
      height: image.height,
      alt:
        index === 0 && altText
          ? altText
          : composeScene(doc, inputs, index, ratio).layers.find((layer) => layer.type === "text" && layer.slot === "headline")?.type === "text"
            ? (snapshot.post.slides[index]?.headline ?? snapshot.post.headline)
            : snapshot.post.headline,
    })),
  };
  const issues = adapter.validate(input);
  if (issues.length > 0 && !state.finalSent) {
    await fail(issues.map((issue) => issue.message).join(" "), "invalid_post");
    return;
  }

  const published = async (done: Extract<PublishResult, { status: "published" }>) => {
    await update(db, id, {
      status: "published",
      external_post_id: done.externalId,
      permalink: done.permalink,
      published_at: new Date().toISOString(),
      last_error: null,
      error_code: null,
      provider_state: state as NonNullable<Json>,
    });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    await db.from("audit_log").insert({
      workspace_id: row.workspace_id,
      actor_id: row.created_by,
      action: "post.published",
      entity: "scheduled_post",
      entity_id: id,
      data: { permalink: done.permalink },
    });
    await notify(db, row, "published", campaign);
  };

  const accountRow = await db.from("social_accounts").select("*").eq("id", row.social_account_id).maybeSingle();
  if (!accountRow.data || accountRow.data.status !== "active" || !accountRow.data.access_token_enc) {
    if (!state.finalSent) {
      await fail("The account is not connected. Connect it again, then try again.", "account_inactive");
      return;
    }
    // The account went away after the final request. What the last run saved may still prove the
    // post went out; nothing can be sent from here: no token, and a network that refuses everything.
    const saved = accountRow.data ? await resumeOffline(adapter, accountRow.data, input, state) : null;
    if (saved) await published(saved);
    else await mayBeLive("the account was disconnected before the result was known.");
    return;
  }
  // Bluesky's host comes from the account's own DID document, so it gets the guarded fetch.
  const http = testFetch ?? (adapter.provider === "bluesky" ? publicFetch : fetch);
  let account: SocialAccount;
  try {
    account = accountFrom(accountRow.data);
    // Renew a token about to run out before using it; a run picking up after the final request
    // only reads what it saved, so it does not renew.
    const expiring = account.tokens.expiresAt && account.tokens.expiresAt.getTime() < Date.now() + 5 * 60_000;
    if (expiring && adapter.refreshToken && !state.finalSent) {
      account = { ...account, tokens: await adapter.refreshToken(account, { fetch: http }) };
      await saveTokens(db, account.id, account.tokens);
    }
  } catch (error) {
    if (error instanceof AccountGoneError) {
      await fail("The account was disconnected.", "account_inactive");
      return;
    }
    if (error instanceof ReconnectError) {
      await db.from("social_accounts").update({ status: "needs_reconnect", updated_at: new Date().toISOString() }).eq("id", row.social_account_id).eq("status", "active");
      await fail("The account needs to be connected again.", "reconnect");
      return;
    }
    throw error;
  }

  let result: PublishResult;
  try {
    result = await adapter.publish(account, input, state, {
      fetch: http,
      // Only what was saved counts: a write that failed leaves state as it was.
      checkpoint: async (next) => {
        await update(db, id, { provider_state: next as NonNullable<Json> });
        state = next;
      },
      saveTokens: (tokens) => saveTokens(db, account.id, tokens),
    });
  } catch (error) {
    if (error instanceof AccountGoneError && !state.finalSent) {
      await fail("The account was disconnected.", "account_inactive");
      return;
    }
    result = { status: "failed", retryable: true, error: error instanceof Error ? error.message : String(error) };
  }

  if (result.status === "published") {
    await published(result);
    return;
  }
  // Waiting on the platform does not use up an attempt.
  const unused = row.attempts - 1;
  if (result.status === "pending") {
    state = result.state;
    await update(db, id, { provider_state: state as NonNullable<Json>, attempts: unused });
    throw new RetryLaterError("Waiting for the platform to process the media", Math.max(5, result.retryAfterSec));
  }
  // After the final request went out, or when the platform itself says the post may be live
  // (Instagram finding its container already published), a person checks.
  if (state.finalSent || result.code === "needs_attention") {
    await mayBeLive(result.error);
    return;
  }
  if (RECONNECT_CODES.has(result.code ?? "")) {
    // The platform no longer accepts the account's sign-in.
    await db.from("social_accounts").update({ status: "needs_reconnect", updated_at: new Date().toISOString() }).eq("id", row.social_account_id).eq("status", "active");
    await fail(result.error, "reconnect");
    return;
  }
  if (result.retryable && result.retryAfterSec) {
    await update(db, id, { status: "scheduled", attempts: unused, last_error: result.error.slice(0, 1000), error_code: result.code ?? "waiting" });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    throw new RetryLaterError(result.error, result.retryAfterSec);
  }
  if (result.retryable && row.attempts < MAX_PUBLISH_ATTEMPTS) {
    await update(db, id, { status: "scheduled", last_error: result.error.slice(0, 1000), error_code: result.code ?? "retrying" });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    throw new RetryLaterError(result.error, publishBackoff(row.attempts));
  }
  await fail(result.error, result.code ?? "failed");
}

const RefreshPayload = z.object({ account_id: z.uuid() });

/** Renews an account's token before it runs out; when it cannot, the owners hear the account needs connecting again. */
export async function refreshToken({ db, job }: JobContext) {
  const { account_id } = RefreshPayload.parse(job.payload);
  const row = await db.from("social_accounts").select("*").eq("id", account_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (!row.data || row.data.status !== "active") return;
  const adapter = adapterFor(row.data.provider, testAdapters);
  if (!adapter.refreshToken) return;
  try {
    const account = accountFrom(row.data);
    const http = testFetch ?? (adapter.provider === "bluesky" ? publicFetch : fetch);
    await saveTokens(db, account.id, await adapter.refreshToken(account, { fetch: http }));
  } catch (error) {
    if (error instanceof AccountGoneError) return;
    if (!(error instanceof ReconnectError)) throw error;
    // A token that cannot be renewed but still works (LinkedIn's, for 60 days)
    // keeps publishing until it runs out; the owners hear about it now either way.
    const expired = !row.data.expires_at || new Date(row.data.expires_at).getTime() <= Date.now();
    if (expired) {
      await db.from("social_accounts").update({ status: "needs_reconnect", updated_at: new Date().toISOString() }).eq("id", account_id).eq("status", "active");
    }
    const owners = await db.from("workspace_members").select("user_id").eq("workspace_id", job.workspace_id).eq("role", "owner").eq("status", "active");
    if (owners.data?.length) {
      await db.from("notifications").insert(
        owners.data.map((owner) => ({ workspace_id: job.workspace_id, user_id: owner.user_id, kind: "account_needs_reconnect" as const })),
      );
    }
  }
}
