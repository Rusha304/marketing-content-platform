import "server-only";
import { verifySignedRequest } from "@/lib/accounts/meta-signed-request";
import { createAnonClient } from "@/lib/db/anon-client";
import { env } from "@/lib/env";

/**
 * Checks a callback from Meta and queues it for the job runner: a removal of
 * the app disconnects, a deletion request also wipes the person's names and
 * Meta ids. "busy" means
 * it could not be recorded, so Meta is told to try again rather than
 * receiving a confirmation for something that will not happen.
 */
export async function receiveMetaCallback(request: Request, kind: "deauthorize" | "deletion"): Promise<"invalid" | "busy" | "queued"> {
  const form = await request.formData().catch(() => null);
  const signed = String(form?.get("signed_request") ?? "");
  const { META_APP_SECRET, INSTAGRAM_APP_SECRET, CRON_SECRET } = env();
  if (!verifySignedRequest(signed, [META_APP_SECRET, INSTAGRAM_APP_SECRET])) return "invalid";
  // The cron secret shows the database that the request comes from this server.
  const { data, error } = await createAnonClient().rpc("receive_meta_revocation", { signed, key: CRON_SECRET ?? "", request_kind: kind });
  return !error && data === true ? "queued" : "busy";
}
