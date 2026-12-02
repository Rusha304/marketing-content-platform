import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { verifySignedRequest } from "@/lib/accounts/meta-signed-request";
import { createAnonClient } from "@/lib/db/anon-client";
import { env } from "@/lib/env";

/**
 * Meta's "Data deletion request" callback. What the app holds from Meta for a
 * person is the connection (tokens and account names). Once Meta's signature
 * checks out, the request is queued and the job runner deletes the
 * connection within a minute; Meta gets the status page and a confirmation
 * code, as it requires.
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const signed = String(form?.get("signed_request") ?? "");
  const { META_APP_SECRET, INSTAGRAM_APP_SECRET, APP_URL } = env();
  if (!verifySignedRequest(signed, [META_APP_SECRET, INSTAGRAM_APP_SECRET])) {
    return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  }
  const { error } = await createAnonClient().rpc("receive_meta_revocation", { signed });
  if (error) return NextResponse.json({ error: "failed" }, { status: 500 });
  const code = randomBytes(8).toString("hex");
  return NextResponse.json({ url: `${APP_URL}/privacy?deleted=${code}`, confirmation_code: code });
}
