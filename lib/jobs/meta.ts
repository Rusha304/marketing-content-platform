import "server-only";
import { verifySignedRequest } from "@/lib/accounts/meta-signed-request";
import type { ServiceClient } from "@/lib/db/service";
import { env } from "@/lib/env";

/**
 * Acts on Meta's deauthorize and data deletion callbacks: each waiting
 * request is checked again against the app secrets, and the accounts it names
 * are disconnected. One that does not check out is deleted, so junk cannot
 * pile up; a genuine one is kept a week, for the record.
 */
export async function processMetaRevocations(db: ServiceClient): Promise<number> {
  const { data, error } = await db.from("meta_revocations").select("id, signed_request").is("processed_at", null).order("id").limit(50);
  if (error) throw new Error(`Could not read Meta's requests: ${error.message}`);
  const { META_APP_SECRET, INSTAGRAM_APP_SECRET } = env();
  for (const request of data) {
    const verified = verifySignedRequest(request.signed_request, [META_APP_SECRET, INSTAGRAM_APP_SECRET]);
    if (!verified) {
      await db.from("meta_revocations").delete().eq("id", request.id);
      continue;
    }
    const revoked = await db.rpc("revoke_meta_accounts", { meta_user: verified.userId });
    if (revoked.error) throw new Error(`Could not disconnect the accounts: ${revoked.error.message}`);
    await db.from("meta_revocations").update({ processed_at: new Date().toISOString() }).eq("id", request.id);
  }
  return data.length;
}
