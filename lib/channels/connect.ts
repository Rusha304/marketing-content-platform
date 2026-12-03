import type { AccountTokens } from "@/lib/channels/adapter";

/** An account a connection step produced, ready to be encrypted and saved. */
export interface ConnectedAccount {
  externalId: string;
  displayName: string;
  handle: string | null;
  tokens: AccountTokens;
  scopes: string[];
  /** Non-secret details the adapter needs later (a PDS host, a Page's id). */
  meta: Record<string, unknown>;
}

/** The OAuth steps of LinkedIn, Instagram and Facebook. */
export interface OAuthProvider {
  provider: "linkedin" | "instagram" | "facebook";
  /**
   * Whether the authorize request carries a PKCE challenge (S256). None of the
   * three offers PKCE to a server-side web app today (docs/platforms), so this
   * is false and `state` plus the app secret protect the exchange.
   */
  pkce: boolean;
  /** Which settings hold the app's id and secret. */
  credentials:
    | { id: "LINKEDIN_CLIENT_ID"; secret: "LINKEDIN_CLIENT_SECRET" }
    | { id: "META_APP_ID"; secret: "META_APP_SECRET" }
    | { id: "INSTAGRAM_APP_ID"; secret: "INSTAGRAM_APP_SECRET" };
  /** `analytics` also asks for the insights permissions (lib/channels/analytics/graph.ts). */
  authorizeUrl(input: { clientId: string; redirectUri: string; state: string; codeChallenge?: string; analytics?: boolean }): string;
  /**
   * Trades the code for tokens and reads who connected. Facebook returns one
   * account per Page the person granted; the others return one.
   */
  exchange(input: {
    code: string;
    redirectUri: string;
    codeVerifier?: string;
    clientId: string;
    clientSecret: string;
    fetch: typeof fetch;
  }): Promise<ConnectedAccount[]>;
}

/** Thrown when connecting fails in a way the person can act on. */
export class ConnectError extends Error {
  constructor(
    message: string,
    readonly code: "denied" | "invalid_credentials" | "no_pages" | "not_professional" | "network" | "failed",
  ) {
    super(message);
    this.name = "ConnectError";
  }
}
