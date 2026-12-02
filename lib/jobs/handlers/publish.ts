import { z } from "zod";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { composeText } from "@/lib/channels/limits";
import type { AccountTokens, ChannelAdapter, ProviderState, PublishInput, SocialAccount } from "@/lib/channels/adapter";
import { ReconnectError } from "@/lib/channels/adapter";
import { adapterFor } from "@/lib/channels/registry";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { composeScene, frameKinds } from "@/lib/design/compose";
import { env } from "@/lib/env";
import { RetryLaterError } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";
import { readSnapshot, snapshotDesign, snapshotInputs } from "@/lib/review/snapshot";
import { decrypt, encrypt } from "@/lib/security/crypto";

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

export async function saveTokens(db: ServiceClient, account: string, tokens: AccountTokens) {
  const { error } = await db
    .from("social_accounts")
    .update({
      access_token_enc: encrypt(tokens.accessToken),
      refresh_token_enc: tokens.refreshToken ? encrypt(tokens.refreshToken) : null,
      expires_at: tokens.expiresAt?.toISOString() ?? null,
      refresh_expires_at: tokens.refreshExpiresAt?.toISOString() ?? null,
      status: "active",
      updated_at: new Date().toISOString(),
    })
    .eq("id", account);
  if (error) throw new Error(`Could not save the tokens: ${error.message}`);
}

/** Publishes one scheduled post: one code path for "publish now" and a scheduled time. */
export async function publishPost({ db, job }: JobContext) {
  const { scheduled_post_id: id } = Payload.parse(job.payload);
  const loaded = await db.from("scheduled_posts").select("*").eq("id", id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (loaded.error) throw new Error(`Could not read the scheduled post: ${loaded.error.message}`);
  const row = loaded.data;
  if (!row || !["scheduled", "publishing"].includes(row.status)) return;
  const post = await db.from("post_variants").select("id, campaign_id, approved_version_id, channel").eq("id", row.post_variant_id).single();
  if (post.error) throw new Error(`Could not read the post: ${post.error.message}`);
  const campaign = post.data.campaign_id;
  let state = (row.provider_state ?? {}) as ProviderState;

  const fail = async (message: string, code: string, kind: NotificationKind = "publish_failed", status: "failed" | "needs_attention" = "failed") => {
    await update(db, id, { status, last_error: message.slice(0, 1000), error_code: code, provider_state: state as NonNullable<Json> });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    await notify(db, row, kind, campaign);
  };

  // A run already started this one and did not finish. If the call that makes
  // the post public may have gone out, someone checks the account rather than
  // risking it twice.
  if (row.status === "publishing" && state.finalSent) {
    await fail("The last attempt stopped after sending the post. Check the account before trying again.", "needs_attention", "needs_attention", "needs_attention");
    return;
  }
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

  const accountRow = await db.from("social_accounts").select("*").eq("id", row.social_account_id).single();
  if (accountRow.error || accountRow.data.status !== "active") {
    await fail("The account is not connected. Connect it again, then try again.", "account_inactive");
    return;
  }
  const adapter = adapterFor(snapshot.post.channel, testAdapters);
  const http = testFetch ?? fetch;
  let account: SocialAccount;
  try {
    account = accountFrom(accountRow.data);
    // Renew a token about to run out before using it.
    const expiring = account.tokens.expiresAt && account.tokens.expiresAt.getTime() < Date.now() + 5 * 60_000;
    if (expiring && adapter.refreshToken) {
      account = { ...account, tokens: await adapter.refreshToken(account, { fetch: http }) };
      await saveTokens(db, account.id, account.tokens);
    }
  } catch (error) {
    if (error instanceof ReconnectError) {
      await db.from("social_accounts").update({ status: "needs_reconnect" }).eq("id", row.social_account_id);
      await fail("The account needs to be connected again.", "account_inactive");
      return;
    }
    throw error;
  }

  const { SUPABASE_URL } = { SUPABASE_URL: env().NEXT_PUBLIC_SUPABASE_URL };
  const input: PublishInput = {
    channel: snapshot.post.channel,
    language: snapshot.post.language,
    text: composeText({ caption: snapshot.post.caption, hashtags: snapshot.post.hashtags, link: snapshot.post.link }),
    caption: snapshot.post.caption,
    hashtags: snapshot.post.hashtags,
    link: snapshot.post.link,
    aiGenerated: row.ai_generated,
    images: (rendered.data ?? []).slice(0, slides).map((image, index) => ({
      url: `${SUPABASE_URL}/storage/v1/object/public/renders/${image.storage_path}`,
      bytes: async () => {
        const file = await db.storage.from("renders").download(image.storage_path);
        if (file.error || !file.data) throw new Error("The image could not be read.");
        return new Uint8Array(await file.data.arrayBuffer());
      },
      mime: "image/jpeg",
      width: image.width,
      height: image.height,
      alt: composeScene(doc, inputs, index, ratio).layers.find((layer) => layer.type === "text" && layer.slot === "headline")?.type === "text"
        ? (snapshot.post.slides[index]?.headline ?? snapshot.post.headline)
        : snapshot.post.headline,
    })),
  };
  const issues = adapter.validate(input);
  if (issues.length > 0) {
    await fail(issues.map((issue) => issue.message).join(" "), "invalid_post");
    return;
  }

  const attempt = row.attempts + 1;
  await update(db, id, { status: "publishing", attempts: attempt });
  await db.rpc("sync_post_status", { post: row.post_variant_id });

  let result;
  try {
    result = await adapter.publish(account, input, state, {
      fetch: http,
      checkpoint: async (next) => {
        state = next;
        await update(db, id, { provider_state: next as NonNullable<Json> });
      },
      saveTokens: (tokens) => saveTokens(db, account.id, tokens),
    });
  } catch (error) {
    result = { status: "failed" as const, retryable: true, error: error instanceof Error ? error.message : String(error) };
  }

  if (result.status === "published") {
    await update(db, id, {
      status: "published",
      external_post_id: result.externalId,
      permalink: result.permalink,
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
      data: { permalink: result.permalink },
    });
    await notify(db, row, "published", campaign);
    return;
  }
  if (result.status === "pending") {
    state = result.state;
    await update(db, id, { provider_state: state as NonNullable<Json>, attempts: row.attempts });
    throw new RetryLaterError("Waiting for the platform to process the media", Math.max(5, result.retryAfterSec));
  }
  // Failed. After the final call went out, nobody can tell whether it posted.
  if (state.finalSent) {
    await fail(`The post may have been published: ${result.error}`, "needs_attention", "needs_attention", "needs_attention");
    return;
  }
  if (result.code === "reconnect") {
    // The platform no longer accepts the account's sign-in.
    await db.from("social_accounts").update({ status: "needs_reconnect", updated_at: new Date().toISOString() }).eq("id", row.social_account_id);
    await fail("The account needs to be connected again.", "reconnect");
    return;
  }
  if (result.retryable && result.retryAfterSec) {
    await update(db, id, { status: "scheduled", attempts: row.attempts, last_error: result.error.slice(0, 1000), error_code: result.code ?? "waiting" });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    throw new RetryLaterError(result.error, result.retryAfterSec);
  }
  if (result.retryable && attempt < MAX_PUBLISH_ATTEMPTS) {
    await update(db, id, { status: "scheduled", last_error: result.error.slice(0, 1000), error_code: result.code ?? "retrying" });
    await db.rpc("sync_post_status", { post: row.post_variant_id });
    throw new RetryLaterError(result.error, publishBackoff(attempt));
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
    await saveTokens(db, account.id, await adapter.refreshToken(account, { fetch: testFetch ?? fetch }));
  } catch (error) {
    if (!(error instanceof ReconnectError)) throw error;
    // A token that cannot be renewed but still works (LinkedIn's, for 60 days)
    // keeps publishing until it runs out; the owners hear about it now either way.
    const expired = !row.data.expires_at || new Date(row.data.expires_at).getTime() <= Date.now();
    if (expired) {
      await db.from("social_accounts").update({ status: "needs_reconnect", updated_at: new Date().toISOString() }).eq("id", account_id);
    }
    const owners = await db.from("workspace_members").select("user_id").eq("workspace_id", job.workspace_id).eq("role", "owner");
    if (owners.data?.length) {
      await db.from("notifications").insert(
        owners.data.map((owner) => ({ workspace_id: job.workspace_id, user_id: owner.user_id, kind: "account_needs_reconnect" as const })),
      );
    }
  }
}
