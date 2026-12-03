import { z } from "zod";
import { checkRefreshToken, type IdpCheck } from "@/lib/auth/idp";
import { env } from "@/lib/env";
import type { JobContext } from "@/lib/jobs/runner";
import { decrypt, encrypt } from "@/lib/security/crypto";

/**
 * Asks the provider whether one Google or Microsoft sign-in still stands.
 * Refused means cut off: record_idp_check ends that session's access at once
 * and alerts the owners. A demo sign-in asks the demo provider instead.
 */

const Payload = z.object({ session_id: z.uuid() });

type Fetch = Parameters<typeof checkRefreshToken>[3];
let testFetch: Fetch | undefined;

/** Tests swap the provider's token endpoint for a fake one. */
export function setIdpFetchForTests(fetchImpl: Fetch | undefined) {
  testFetch = fetchImpl;
}

export async function checkIdpSession({ db, job }: JobContext) {
  const { session_id } = Payload.parse(job.payload);
  const row = await db.from("session_logins").select("*").eq("session_id", session_id).maybeSingle();
  if (row.error) throw new Error(`Could not read the sign-in: ${row.error.message}`);
  const login = row.data;
  if (!login || login.idp_revoked_at) return;

  let result: IdpCheck;
  if (login.demo) {
    const demo = await db.from("demo_identities").select("disabled").eq("email", login.email ?? "").maybeSingle();
    if (demo.error) throw new Error(`Could not read the demo identity: ${demo.error.message}`);
    result = !demo.data
      ? { status: "revoked", reason: "removed at the demo provider" }
      : demo.data.disabled
        ? { status: "revoked", reason: "turned off at the demo provider" }
        : { status: "active" };
  } else {
    const e = env();
    const config =
      login.provider === "google"
        ? { clientId: e.GOOGLE_OAUTH_CLIENT_ID, clientSecret: e.GOOGLE_OAUTH_CLIENT_SECRET, tenant: null }
        : { clientId: e.AZURE_OAUTH_CLIENT_ID, clientSecret: e.AZURE_OAUTH_CLIENT_SECRET, tenant: login.tenant ?? e.AZURE_OAUTH_TENANT ?? null };
    let token: string | null = null;
    try {
      token = login.refresh_enc ? decrypt(login.refresh_enc) : null;
    } catch {
      // A token this app cannot read (garbage, or a key since replaced) can never show the person is still there.
      token = null;
    }
    result = !token
      ? { status: "revoked", reason: "the refresh token cannot be read" }
      : config.clientId && config.clientSecret
        ? await checkRefreshToken(login.provider as "google" | "azure", token, { ...config, clientId: config.clientId, clientSecret: config.clientSecret }, testFetch)
        : { status: "unknown", reason: "no provider settings" };
  }

  const { error } = await db.rpc("record_idp_check", {
    session: session_id,
    outcome: result.status,
    new_refresh_enc: result.status === "active" && result.refreshToken ? encrypt(result.refreshToken) : (null as unknown as string),
    detail: result.status === "active" ? (null as unknown as string) : result.reason,
  });
  if (error) throw new Error(`Could not record the sign-in check: ${error.message}`);
}
