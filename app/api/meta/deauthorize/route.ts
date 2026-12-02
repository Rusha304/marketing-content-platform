import { NextResponse, type NextRequest } from "next/server";
import { receiveMetaCallback } from "@/lib/accounts/meta-callback";

/**
 * Meta calls this when someone removes the app from their Instagram or
 * Facebook account. Once Meta's signature checks out, the request is queued;
 * the job runner disconnects the matching accounts within a minute. Register
 * it as the "Deauthorize callback URL".
 */
export async function POST(request: NextRequest) {
  const result = await receiveMetaCallback(request, "deauthorize");
  if (result === "invalid") return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  if (result === "busy") return NextResponse.json({ error: "try again later" }, { status: 503 });
  return NextResponse.json({ ok: true });
}
