import { NextResponse, type NextRequest } from "next/server";
import { verifySignedRequest } from "@/lib/accounts/meta-signed-request";
import { createAnonClient } from "@/lib/db/anon-client";
import { env } from "@/lib/env";

/**
 * Meta calls this when someone removes the app from their Instagram or
 * Facebook account. Once Meta's signature checks out, the request is queued;
 * the job runner disconnects the matching accounts within a minute. Register
 * it as the "Deauthorize callback URL".
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const signed = String(form?.get("signed_request") ?? "");
  const { META_APP_SECRET, INSTAGRAM_APP_SECRET } = env();
  if (!verifySignedRequest(signed, [META_APP_SECRET, INSTAGRAM_APP_SECRET])) {
    return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  }
  const { error } = await createAnonClient().rpc("receive_meta_revocation", { signed });
  if (error) return NextResponse.json({ error: "failed" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
