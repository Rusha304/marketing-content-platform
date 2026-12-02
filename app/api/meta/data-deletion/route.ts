import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { receiveMetaCallback } from "@/lib/accounts/meta-callback";
import { env } from "@/lib/env";

/**
 * Meta's "Data deletion request" callback. What the app holds from Meta for a
 * person is the connection (tokens and account names). Once Meta's signature
 * checks out, the request is queued and the job runner deletes the
 * connection within a minute; Meta gets the status page and a confirmation
 * code, as it requires. A request that could not be queued gets a 503, so
 * Meta tries again.
 */
export async function POST(request: NextRequest) {
  const result = await receiveMetaCallback(request);
  if (result === "invalid") return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  if (result === "busy") return NextResponse.json({ error: "try again later" }, { status: 503 });
  const code = randomBytes(8).toString("hex");
  return NextResponse.json({ url: `${env().APP_URL}/privacy?deleted=${code}`, confirmation_code: code });
}
