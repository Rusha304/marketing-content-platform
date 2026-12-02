import { NextResponse, type NextRequest } from "next/server";
import { verifySignedRequest } from "@/lib/accounts/meta-signed-request";
import { createServiceClient } from "@/lib/db/service";
import { env } from "@/lib/env";

/**
 * Meta calls this when someone removes the app from their Instagram or
 * Facebook account: their connected accounts are disconnected here too.
 * Register it as the "Deauthorize callback URL".
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const { META_APP_SECRET, INSTAGRAM_APP_SECRET } = env();
  const verified = verifySignedRequest(String(form?.get("signed_request") ?? ""), [META_APP_SECRET, INSTAGRAM_APP_SECRET]);
  if (!verified) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  const { error } = await createServiceClient().rpc("revoke_meta_accounts", { meta_user: verified.userId });
  if (error) return NextResponse.json({ error: "failed" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
