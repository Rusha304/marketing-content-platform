import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { verifySignedRequest } from "@/lib/accounts/meta-signed-request";
import { createServiceClient } from "@/lib/db/service";
import { env } from "@/lib/env";

/**
 * Meta's "Data deletion request" callback. What the app holds from Meta for a
 * person is the connection (tokens and account names): it is deleted at once,
 * and Meta gets the status page and a confirmation code, as it requires.
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const { META_APP_SECRET, INSTAGRAM_APP_SECRET, APP_URL } = env();
  const verified = verifySignedRequest(String(form?.get("signed_request") ?? ""), [META_APP_SECRET, INSTAGRAM_APP_SECRET]);
  if (!verified) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  const { error } = await createServiceClient().rpc("revoke_meta_accounts", { meta_user: verified.userId });
  if (error) return NextResponse.json({ error: "failed" }, { status: 500 });
  const code = randomBytes(8).toString("hex");
  return NextResponse.json({ url: `${APP_URL}/privacy?deleted=${code}`, confirmation_code: code });
}
