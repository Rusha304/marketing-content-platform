import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { cookieName, openState, RETURN_COOKIE } from "@/lib/accounts/oauth-state";
import { saveConnected } from "@/lib/accounts/save";
import { getUser } from "@/lib/auth/session";
import { ConnectError } from "@/lib/channels/connect";
import { isOAuthChannel, OAUTH, oauthCredentials, redirectUri } from "@/lib/channels/oauth";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";

/** Where the provider sends the person back: checks the state, trades the code for tokens and saves the accounts. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const appUrl = env().APP_URL;
  if (!isOAuthChannel(provider)) return NextResponse.redirect(new URL("/", appUrl));
  const user = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", appUrl));

  const search = request.nextUrl.searchParams;
  const state = openState(request.cookies.get(cookieName(provider))?.value, search.get("state"), user.id);
  // Without a matching state nothing is exchanged: the request did not start here, or it took
  // longer than the state lasts. The person goes back to the accounts page they started from.
  if (!state) {
    const started = request.cookies.get(RETURN_COOKIE)?.value ?? "";
    const target = z.uuid().safeParse(started).success ? `/${started}/settings/accounts?error=expired` : "/";
    const response = NextResponse.redirect(new URL(target, appUrl));
    response.cookies.delete({ name: cookieName(provider), path: `/api/oauth/${provider}` });
    return response;
  }
  const back = (query: string) => {
    const response = NextResponse.redirect(new URL(`/${state.workspace}/settings/accounts?${query}`, appUrl));
    response.cookies.delete({ name: cookieName(provider), path: `/api/oauth/${provider}` });
    return response;
  };
  const code = search.get("code");
  if (search.get("error") || !code) return back("error=denied");
  const credentials = oauthCredentials(provider);
  if (!credentials) return back("error=notConfigured");

  try {
    const accounts = await OAUTH[provider].exchange({
      code,
      redirectUri: redirectUri(provider),
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      fetch,
    });
    const supabase = await createClient();
    const saved = await saveConnected(supabase, state.workspace, provider, accounts);
    return back(`connected=${provider}&count=${saved}`);
  } catch (error) {
    if (error instanceof ConnectError) return back(`error=${error.code === "no_pages" ? "noPages" : error.code === "not_professional" ? "notProfessional" : "failed"}`);
    console.error(`Connecting ${provider} failed:`, error instanceof Error ? error.message : error);
    return back("error=failed");
  }
}
