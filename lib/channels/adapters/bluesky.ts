import type {
  AccountTokens,
  ChannelAdapter,
  ProviderState,
  PublishContext,
  PublishInput,
  PublishResult,
  SocialAccount,
  ValidationIssue,
} from "@/lib/channels/adapter";
import { ReconnectError } from "@/lib/channels/adapter";
import type { ConnectedAccount } from "@/lib/channels/connect";
import { ConnectError } from "@/lib/channels/connect";
import { measure } from "@/lib/channels/limits";
import { CHANNEL_IMAGES, CHANNEL_LIMITS } from "@/lib/channels/specs";

/**
 * Bluesky (AT Protocol) with a handle and an app password, as described in
 * docs/platforms/bluesky.md. Images are uploaded as blobs, then one
 * createRecord makes the post public. The record key is chosen before that
 * call and saved, so a later attempt can find the post instead of making a
 * second one.
 */

const APPVIEW = "https://public.api.bsky.app";
const PLC_DIRECTORY = "https://plc.directory";
// Bluesky-hosted accounts manage sessions on the entryway, not on their PDS.
const ENTRYWAY = "https://bsky.social";
const TIMEOUT_MS = 20_000;
const MAX_IMAGES = 4;
// Blobs no record points to are deleted after "minutes"; older ones are uploaded again.
const BLOB_TTL_MS = 5 * 60_000;
// Renew a session this close to its expiry before the final call, which must not be repeated.
const EXPIRY_MARGIN_MS = 60_000;
const POST_COLLECTION = "app.bsky.feed.post";

const HANDLE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const TID = /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/;
const S32 = "234567abcdefghijklmnopqrstuvwxyz";

const encoder = new TextEncoder();

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

type XrpcResult =
  | { ok: true; status: number; body: unknown }
  | { ok: false; status: number; error: string; message: string };

/** One request: a 20 second deadline, and the XRPC error name pulled out of the body when there is one. */
async function xrpc(fetcher: typeof fetch, url: string, init: RequestInit): Promise<XrpcResult> {
  let response: Response;
  try {
    // A redirect could point anywhere, an internal address included: none is followed.
    response = await fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const name = typeof error === "object" && error !== null && "name" in error ? error.name : "";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    return { ok: false, status: 0, error: timedOut ? "Timeout" : "NetworkError", message: "" };
  }
  let body: unknown = null;
  try {
    const text = await response.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    // A proxy's HTML error page, or a body cut off by the deadline.
    body = null;
  }
  if (response.ok) return { ok: true, status: response.status, body };
  const error = isRecord(body) && typeof body.error === "string" ? body.error : "";
  const message = isRecord(body) && typeof body.message === "string" ? body.message : "";
  return { ok: false, status: response.status, error, message };
}

/** Worth trying again later: no answer, rate limited, or a server error (501 means the route is missing, so no). */
const isTransient = (result: XrpcResult) =>
  !result.ok && (result.status === 0 || result.status === 429 || (result.status >= 500 && result.status !== 501));

const AUTH_ERRORS = new Set(["ExpiredToken", "InvalidToken", "AuthenticationRequired", "AuthMissing"]);
const isAuthFailure = (result: XrpcResult) => !result.ok && (AUTH_ERRORS.has(result.error) || result.status === 401);

// The final call was answered with a clear "already there": the record key from an earlier attempt was used.
const isConflict = (result: XrpcResult) =>
  !result.ok &&
  (result.status === 409 ||
    ["RecordAlreadyExists", "InvalidSwap", "AlreadyExists"].includes(result.error) ||
    /already exists|already a value/i.test(result.message));

/** Claims of a JWT, without checking it: only to read when it expires. */
function jwtClaims(token: string): Json | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const binary = atob(base64);
    const parsed: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function jwtExpiry(token: string): Date | null {
  const exp = jwtClaims(token)?.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? new Date(exp * 1000) : null;
}

/**
 * An https origin that is a real public name. The PDS address comes from a
 * DID document the account's owner controls, and the app password is sent
 * there, so IP literals, localhost and credentials in the URL are refused.
 */
function safeOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host)) return null;
  if (host === "localhost" || /\.(localhost|local|internal|arpa)$/.test(host)) return null;
  return url.origin;
}

interface Session {
  did: string;
  handle: string;
  accessJwt: string;
  refreshJwt: string;
  body: Json;
}

function sessionFrom(body: unknown): Session | null {
  if (!isRecord(body)) return null;
  const { did, handle, accessJwt, refreshJwt } = body;
  if (typeof did !== "string" || typeof handle !== "string" || typeof accessJwt !== "string" || typeof refreshJwt !== "string") return null;
  return { did, handle, accessJwt, refreshJwt, body };
}

/** The refresh token column holds the refresh JWT and the app password, so a spent session can be replaced without the person. */
function tokensFrom(session: Session, appPassword: string | null): AccountTokens {
  return {
    accessToken: session.accessJwt,
    refreshToken: JSON.stringify({ refreshJwt: session.refreshJwt, appPassword }),
    expiresAt: jwtExpiry(session.accessJwt),
  };
}

function readSecret(refreshToken: string | null): { refreshJwt: string; appPassword: string | null } | null {
  if (!refreshToken) return null;
  try {
    const parsed: unknown = JSON.parse(refreshToken);
    if (isRecord(parsed) && typeof parsed.refreshJwt === "string") {
      return { refreshJwt: parsed.refreshJwt, appPassword: typeof parsed.appPassword === "string" ? parsed.appPassword : null };
    }
  } catch {
    // Not ours: treated as no session.
  }
  return null;
}

function hostsOf(account: SocialAccount): { pds: string; sessionHost: string } | null {
  const pds = safeOrigin(account.meta.pds);
  if (!pds) return null;
  return { pds, sessionHost: safeOrigin(account.meta.sessionHost) ?? pds };
}

type Renewal = { ok: true; tokens: AccountTokens } | { ok: false; reconnect: boolean };

/**
 * A new session: refreshSession first (refresh tokens rotate, so the caller
 * saves the new pair at once), then a fresh login with the stored app
 * password. Only answers about the credentials mean "reconnect"; an outage
 * does not.
 */
async function renewSession(account: SocialAccount, fetcher: typeof fetch): Promise<Renewal> {
  const hosts = hostsOf(account);
  const secret = readSecret(account.tokens.refreshToken);
  if (!hosts || !secret) return { ok: false, reconnect: true };
  const refreshed = await xrpc(fetcher, `${hosts.sessionHost}/xrpc/com.atproto.server.refreshSession`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret.refreshJwt}` },
  });
  if (refreshed.ok) {
    const session = sessionFrom(refreshed.body);
    if (session && session.did === account.externalId) return { ok: true, tokens: tokensFrom(session, secret.appPassword) };
  } else if (isTransient(refreshed)) {
    return { ok: false, reconnect: false };
  }
  if (!secret.appPassword) return { ok: false, reconnect: true };
  const created = await xrpc(fetcher, `${hosts.sessionHost}/xrpc/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: account.handle ?? account.externalId, password: secret.appPassword }),
  });
  if (created.ok) {
    const session = sessionFrom(created.body);
    // A handle can move to another account; never post as someone else.
    if (session && session.did === account.externalId) return { ok: true, tokens: tokensFrom(session, secret.appPassword) };
    return { ok: false, reconnect: true };
  }
  return { ok: false, reconnect: !isTransient(created) };
}

/** A record key in the TID format: microseconds since 1970 and a 10-bit clock id, in sortable base32. */
export function newTid(nowMs: number = Date.now(), clockId: number = Math.floor(Math.random() * 1024)): string {
  let value = ((BigInt(Math.floor(nowMs)) * 1000n) << 10n) | BigInt(clockId & 1023);
  let out = "";
  for (let i = 0; i < 13; i += 1) {
    out = S32.charAt(Number(value & 31n)) + out;
    value >>= 5n;
  }
  return out;
}

export interface Facet {
  index: { byteStart: number; byteEnd: number };
  features: ({ $type: "app.bsky.richtext.facet#link"; uri: string } | { $type: "app.bsky.richtext.facet#tag"; tag: string })[];
}

/**
 * Links and hashtags as rich-text facets. Bluesky detects neither itself, and
 * offsets are UTF-8 bytes, not string indices. Facets must not overlap, so a
 * "#" inside a link is not a tag.
 */
export function facetsFor(text: string, link: string | null): Facet[] {
  const bytesTo = (index: number) => encoder.encode(text.slice(0, index)).length;
  const ranges: { start: number; end: number; feature: Facet["features"][number] }[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    let url = match[0].replace(/[.,;:!?'"]+$/, "");
    if (url.endsWith(")") && !url.includes("(")) url = url.replace(/\)+$/, "");
    ranges.push({ start: match.index, end: match.index + url.length, feature: { $type: "app.bsky.richtext.facet#link", uri: url } });
  }
  // A bare-domain link the post carries is still made clickable.
  if (link && !/^https?:\/\//i.test(link)) {
    const at = text.lastIndexOf(link);
    if (at >= 0) ranges.push({ start: at, end: at + link.length, feature: { $type: "app.bsky.richtext.facet#link", uri: `https://${link}` } });
  }
  const insideLink = (start: number, end: number) => ranges.some((range) => start < range.end && end > range.start);
  for (const match of text.matchAll(/(^|\s)#([^\s#]+)/gu)) {
    const tag = (match[2] ?? "").replace(/\p{P}+$/u, "");
    if (!tag || /^\d/.test(tag) || measure(tag, true) > 64 || encoder.encode(tag).length > 640) continue;
    const start = match.index + (match[1] ?? "").length;
    const end = start + 1 + tag.length;
    if (insideLink(start, end)) continue;
    ranges.push({ start, end, feature: { $type: "app.bsky.richtext.facet#tag", tag } });
  }
  return ranges
    .sort((a, b) => a.start - b.start)
    .map((range) => ({ index: { byteStart: bytesTo(range.start), byteEnd: bytesTo(range.end) }, features: [range.feature] }));
}

type Failure = Extract<PublishResult, { status: "failed" }>;

/** Ends a publish run early with this result. */
class Halt extends Error {
  constructor(readonly result: Failure) {
    super(result.error);
  }
}

const RECONNECT: Failure = {
  status: "failed",
  retryable: false,
  error: "The Bluesky account needs to be connected again: its app password no longer works.",
  code: "reconnect",
};

/** What a person reads when a request fails, and whether trying later can help. */
function failureFrom(result: XrpcResult, doing: string): Failure {
  if (result.ok) return { status: "failed", retryable: true, error: `Bluesky gave an unexpected answer while ${doing}.` };
  if (result.status === 0) {
    const error = result.error === "Timeout" ? `Bluesky did not answer in time while ${doing}.` : `Bluesky could not be reached while ${doing}.`;
    return { status: "failed", retryable: true, error };
  }
  if (result.status === 429) return { status: "failed", retryable: true, error: `Bluesky is limiting requests from this account; ${doing} will be tried again.` };
  if (isTransient(result)) return { status: "failed", retryable: true, error: `Bluesky had a server error (${result.status}) while ${doing}.` };
  if (isAuthFailure(result)) return RECONNECT;
  if (["AccountTakedown", "AccountDeactivated", "AccountSuspended"].includes(result.error)) {
    return { status: "failed", retryable: false, error: "The Bluesky account is suspended, taken down or deactivated.", code: "account_unavailable" };
  }
  if (["InvalidMimeType", "InvalidSize", "BlobTooLarge", "PayloadTooLarge"].includes(result.error) || result.status === 413) {
    return { status: "failed", retryable: false, error: "Bluesky refused an image: its type or size is not accepted.", code: "invalid_media" };
  }
  const detail = result.message ? `: ${result.message.slice(0, 200)}` : ".";
  return { status: "failed", retryable: false, error: `Bluesky refused the request while ${doing}${detail}`, code: "rejected" };
}

interface StoredBlob {
  blob: Json;
  uploadedAt: string;
}

function storedBlobs(state: ProviderState): (StoredBlob | null)[] {
  if (!Array.isArray(state.blobs)) return [];
  return state.blobs.map((entry: unknown) =>
    isRecord(entry) && isRecord(entry.blob) && typeof entry.uploadedAt === "string" ? { blob: entry.blob, uploadedAt: entry.uploadedAt } : null,
  );
}

const isBlobRef = (value: unknown): value is Json =>
  isRecord(value) && value.$type === "blob" && isRecord(value.ref) && typeof value.ref.$link === "string" && typeof value.mimeType === "string";

const permalink = (account: SocialAccount, rkey: string) =>
  `https://bsky.app/profile/${account.handle ?? account.externalId}/post/${rkey}`;

function published(account: SocialAccount, rkey: string, uri?: unknown): PublishResult {
  const externalId = typeof uri === "string" && uri.startsWith("at://") ? uri : `at://${account.externalId}/${POST_COLLECTION}/${rkey}`;
  const key = externalId.split("/").pop() || rkey;
  return { status: "published", externalId, permalink: permalink(account, key) };
}

async function publish(account: SocialAccount, post: PublishInput, state: ProviderState, context: PublishContext): Promise<PublishResult> {
  const hosts = hostsOf(account);
  const did = account.externalId;
  if (!hosts || !did.startsWith("did:")) return RECONNECT;
  let current: ProviderState = { ...state };
  let accessJwt = account.tokens.accessToken;
  let renewed = false;

  // At most one renewal per run: a second auth failure means the credentials are gone.
  const renew = async () => {
    renewed = true;
    const result = await renewSession(account, context.fetch);
    if (!result.ok) {
      throw new Halt(result.reconnect ? RECONNECT : { status: "failed", retryable: true, error: "Bluesky could not renew the session right now.", code: "session" });
    }
    await context.saveTokens(result.tokens);
    accessJwt = result.tokens.accessToken;
  };

  // For every request but the final one, which is never sent twice.
  const authed = async (url: string, init: (token: string) => RequestInit) => {
    const first = await xrpc(context.fetch, url, init(accessJwt));
    if (!isAuthFailure(first) || renewed) return first;
    await renew();
    return xrpc(context.fetch, url, init(accessJwt));
  };

  try {
    const storedKey = typeof state.rkey === "string" && TID.test(state.rkey) ? state.rkey : null;
    // An earlier attempt may have created the post with this key: look before sending again.
    if (storedKey) {
      const query = new URLSearchParams({ repo: did, collection: POST_COLLECTION, rkey: storedKey });
      const found = await xrpc(context.fetch, `${hosts.pds}/xrpc/com.atproto.repo.getRecord?${query}`, { method: "GET" });
      if (found.ok) return published(account, storedKey, isRecord(found.body) ? found.body.uri : undefined);
      if (isTransient(found)) return failureFrom(found, "checking an earlier attempt");
    }

    if (post.images.length === 0) return { status: "failed", retryable: false, error: "There is no image to post.", code: "no_images" };
    if (post.images.length > MAX_IMAGES) {
      return { status: "failed", retryable: false, error: `Bluesky takes at most ${MAX_IMAGES} images in a post.`, code: "too_many_images" };
    }

    const previous = storedBlobs(state);
    const reusable = post.images.map((_, index) => {
      const saved = previous[index];
      return saved && Date.now() - Date.parse(saved.uploadedAt) < BLOB_TTL_MS ? saved : null;
    });
    // Read and size-check every image first, so an oversized one fails before anything is uploaded.
    const pending = new Map<number, Uint8Array>();
    for (const [index, image] of post.images.entries()) {
      if (reusable[index]) continue;
      const bytes = await image.bytes();
      if (bytes.byteLength > CHANNEL_IMAGES.bluesky.maxBytes) {
        return {
          status: "failed",
          retryable: false,
          error: `Image ${index + 1} is larger than 2 MB, the most Bluesky accepts.`,
          code: "image_too_large",
        };
      }
      pending.set(index, bytes);
    }

    const blobs: StoredBlob[] = [];
    for (const [index, image] of post.images.entries()) {
      const saved = reusable[index];
      if (saved) {
        blobs.push(saved);
        continue;
      }
      const bytes = pending.get(index) ?? (await image.bytes());
      const uploaded = await authed(`${hosts.pds}/xrpc/com.atproto.repo.uploadBlob`, (token) => ({
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": image.mime },
        body: new Uint8Array(bytes),
      }));
      const blob = uploaded.ok && isRecord(uploaded.body) ? uploaded.body.blob : undefined;
      if (!isBlobRef(blob)) return failureFrom(uploaded, `uploading image ${index + 1}`);
      blobs.push({ blob, uploadedAt: new Date().toISOString() });
      current = { ...current, blobs: [...blobs] };
      await context.checkpoint(current);
    }

    const language = post.language.split(/[-_]/)[0]?.toLowerCase();
    const facets = facetsFor(post.text, post.link);
    const record: Json = {
      $type: POST_COLLECTION,
      text: post.text,
      createdAt: new Date().toISOString(),
      ...(language ? { langs: [language] } : {}),
      ...(facets.length > 0 ? { facets } : {}),
      embed: {
        $type: "app.bsky.embed.images",
        images: post.images.map((image, index) => ({
          alt: image.alt,
          image: blobs[index]?.blob,
          ...(Number.isInteger(image.width) && Number.isInteger(image.height) && image.width >= 1 && image.height >= 1
            ? { aspectRatio: { width: image.width, height: image.height } }
            : {}),
        })),
      },
    };

    // The final call cannot be retried within this run, so renew a session about to run out now.
    const expiry = jwtExpiry(accessJwt) ?? account.tokens.expiresAt;
    if (!renewed && expiry && expiry.getTime() < Date.now() + EXPIRY_MARGIN_MS) await renew();

    const rkey = storedKey ?? newTid();
    current = { ...current, blobs, rkey, finalSent: true };
    await context.checkpoint(current);
    const created = await xrpc(context.fetch, `${hosts.pds}/xrpc/com.atproto.repo.createRecord`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessJwt}`, "content-type": "application/json" },
      body: JSON.stringify({ repo: did, collection: POST_COLLECTION, rkey, record }),
    });
    if (created.ok) return published(account, rkey, isRecord(created.body) ? created.body.uri : undefined);
    // Only a key an earlier attempt sent can already exist.
    if (storedKey && isConflict(created)) return published(account, rkey);
    // No answer or a server error: the post may exist, so finalSent stays and someone checks.
    if (created.status === 0 || (created.status >= 500 && created.status !== 501)) return failureFrom(created, "publishing the post");

    // A clear refusal (rate limits included): nothing was created, so the next attempt may send again with the same key.
    current = { ...current, finalSent: false };
    if (created.error === "BlobNotFound") current = { ...current, blobs: [] };
    await context.checkpoint(current);
    if (created.error === "BlobNotFound") {
      return { status: "failed", retryable: true, error: "Bluesky had already deleted the uploaded images; they will be uploaded again.", code: "blob_expired" };
    }
    if (isAuthFailure(created) && !renewed) {
      await renew();
      return { status: "failed", retryable: true, error: "The Bluesky session expired while posting; it will be tried again.", code: "session" };
    }
    return failureFrom(created, "publishing the post");
  } catch (error) {
    if (error instanceof Halt) return error.result;
    throw error;
  }
}

function validate(post: PublishInput): ValidationIssue[] {
  const limits = CHANNEL_LIMITS.bluesky;
  const issues: ValidationIssue[] = [];
  const length = measure(post.text, true);
  const bytes = encoder.encode(post.text).length;
  if (length > limits.maxLength) {
    issues.push({ code: "text_too_long", params: { length, max: limits.maxLength }, message: `The text is ${length} characters; Bluesky allows ${limits.maxLength}.` });
  } else if (limits.maxBytes !== null && bytes > limits.maxBytes) {
    issues.push({ code: "text_too_many_bytes", params: { length: bytes, max: limits.maxBytes }, message: `The text is ${bytes} bytes; Bluesky allows ${limits.maxBytes}.` });
  }
  if (post.images.length === 0) issues.push({ code: "no_images", message: "There is no image to post." });
  const maxImages = Math.min(limits.carousel?.max ?? 1, MAX_IMAGES);
  if (post.images.length > maxImages) {
    issues.push({ code: "too_many_images", params: { count: post.images.length, max: maxImages }, message: `Bluesky takes at most ${maxImages} images in a post; this one has ${post.images.length}.` });
  }
  if (post.hashtags.length > limits.maxHashtags) {
    issues.push({ code: "too_many_hashtags", params: { count: post.hashtags.length, max: limits.maxHashtags }, message: `Use at most ${limits.maxHashtags} hashtags on Bluesky; this post has ${post.hashtags.length}.` });
  }
  return issues;
}

export const blueskyAdapter: ChannelAdapter = {
  provider: "bluesky",
  connectType: "app_password",
  async refreshToken(account, context) {
    const result = await renewSession(account, context.fetch);
    if (result.ok) return result.tokens;
    if (result.reconnect) throw new ReconnectError("The Bluesky app password no longer works.");
    throw new Error("Bluesky could not renew the session right now.");
  },
  validate,
  publish,
};

function didDocumentUrl(did: string): string | null {
  if (/^did:plc:[a-z2-7]+$/.test(did)) return `${PLC_DIRECTORY}/${did}`;
  const host = did.startsWith("did:web:") ? did.slice("did:web:".length) : null;
  // atproto allows only a bare host name in did:web (no path, no port).
  const origin = host && /^[a-z0-9.-]+$/i.test(host) ? safeOrigin(`https://${host}`) : null;
  return origin ? `${origin}/.well-known/did.json` : null;
}

function pdsFrom(didDoc: unknown): string | null {
  if (!isRecord(didDoc) || !Array.isArray(didDoc.service)) return null;
  for (const service of didDoc.service as unknown[]) {
    if (isRecord(service) && typeof service.id === "string" && service.id.endsWith("#atproto_pds") && service.type === "AtprotoPersonalDataServer") {
      return safeOrigin(service.serviceEndpoint);
    }
  }
  return null;
}

/**
 * Connects an account with its handle and an app password: finds the
 * account's PDS from its DID document, logs in where sessions live, and reads
 * the display name.
 */
export async function connectBluesky(input: { identifier: string; appPassword: string; fetch: typeof fetch }): Promise<ConnectedAccount> {
  const typed = input.identifier.trim().replace(/^@/, "");
  const identifier = typed.startsWith("did:") ? typed : typed.toLowerCase();
  const password = input.appPassword.trim();
  const unreachable = () => new ConnectError("Bluesky could not be reached. Try again in a moment.", "network");

  let did = identifier;
  if (!identifier.startsWith("did:")) {
    if (!HANDLE.test(identifier)) throw new ConnectError("Enter the account's Bluesky handle, like name.bsky.social.", "invalid_credentials");
    const resolved = await xrpc(input.fetch, `${APPVIEW}/xrpc/com.atproto.identity.resolveHandle?${new URLSearchParams({ handle: identifier })}`, {
      method: "GET",
    });
    if (!resolved.ok) {
      if (isTransient(resolved)) throw unreachable();
      throw new ConnectError("No Bluesky account has that handle.", "invalid_credentials");
    }
    const found = isRecord(resolved.body) ? resolved.body.did : undefined;
    if (typeof found !== "string" || !found.startsWith("did:")) throw new ConnectError("Bluesky gave an unexpected answer about that handle.", "failed");
    did = found;
  }

  const documentUrl = didDocumentUrl(did);
  if (!documentUrl) throw new ConnectError("This Bluesky account uses an identity the app cannot read.", "failed");
  const didDoc = await xrpc(input.fetch, documentUrl, { method: "GET" });
  if (!didDoc.ok) {
    if (isTransient(didDoc)) throw unreachable();
    throw new ConnectError("The account's identity document could not be read.", "failed");
  }
  const pds = pdsFrom(didDoc.body);
  if (!pds) throw new ConnectError("The account's identity document does not name a usable server.", "failed");
  const sessionHost = new URL(pds).hostname.endsWith(".host.bsky.network") ? ENTRYWAY : pds;

  const created = await xrpc(input.fetch, `${sessionHost}/xrpc/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  if (!created.ok) {
    if (created.error === "AuthFactorTokenRequired") {
      throw new ConnectError("That is the account's main password. Create an app password in Bluesky's settings and use it here.", "invalid_credentials");
    }
    if (created.error === "AccountTakedown") throw new ConnectError("This Bluesky account has been taken down.", "failed");
    if (isTransient(created)) throw unreachable();
    if (isAuthFailure(created) || created.status === 400) throw new ConnectError("The handle or app password is not right.", "invalid_credentials");
    throw new ConnectError("Bluesky refused the sign-in.", "failed");
  }
  const session = sessionFrom(created.body);
  if (!session) throw new ConnectError("Bluesky gave an unexpected answer to the sign-in.", "failed");
  if (session.did !== did) throw new ConnectError("Bluesky signed in a different account than the handle points to.", "failed");
  const status = session.body.status;
  if (session.body.active === false || typeof status === "string") {
    throw new ConnectError(`This Bluesky account is ${typeof status === "string" ? status : "not active"}.`, "failed");
  }
  // App passwords carry an app-password scope; the main password must not be stored.
  if (jwtClaims(session.accessJwt)?.scope === "com.atproto.access") {
    throw new ConnectError("That is the account's main password. Create an app password in Bluesky's settings and use it here.", "invalid_credentials");
  }

  let displayName = session.handle;
  const profile = await xrpc(input.fetch, `${APPVIEW}/xrpc/app.bsky.actor.getProfile?${new URLSearchParams({ actor: session.did })}`, { method: "GET" });
  if (profile.ok && isRecord(profile.body) && typeof profile.body.displayName === "string" && profile.body.displayName.trim()) {
    displayName = profile.body.displayName.trim();
  }

  return {
    externalId: session.did,
    displayName,
    handle: session.handle,
    tokens: tokensFrom(session, password),
    scopes: [],
    meta: { pds, sessionHost },
  };
}
