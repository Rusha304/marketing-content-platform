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
import { INSTAGRAM_ANALYTICS_SCOPES } from "@/lib/channels/analytics/graph";
import type { ConnectedAccount, OAuthProvider } from "@/lib/channels/connect";
import { ConnectError } from "@/lib/channels/connect";
import { measure } from "@/lib/channels/limits";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";

/**
 * Instagram professional accounts through Instagram Login (graph.instagram.com),
 * as described in docs/platforms/instagram.md. Images go by public URL: Meta
 * fetches them itself, so no bytes are uploaded.
 */

/** Every current doc example uses v27.0; v26.0 is the confirmed fallback. */
export const IG_API_VERSION = "v27.0";
const GRAPH = "https://graph.instagram.com";
const API = `${GRAPH}/${IG_API_VERSION}`;
const TIMEOUT_MS = 20_000;
const SCOPES = ["instagram_business_basic", "instagram_business_content_publish"];
/** Seconds between status checks while Instagram prepares the media. */
const POLL_SEC = 10;
/** About five minutes of checks (the docs' own ceiling) before giving this attempt up. */
const MAX_POLLS = 30;
/** What the docs give for a long-lived token when the answer leaves it out. */
const LONG_LIVED_SEC = 5_184_000;

type Http = typeof fetch;

// ---------------------------------------------------------------------------
// HTTP and Graph errors

interface GraphError {
  code: number | null;
  subcode: number | null;
  type: string | null;
}

type Reply =
  | { kind: "ok"; text: string; body: Record<string, unknown> }
  | { kind: "http"; status: number; error: GraphError | null }
  | { kind: "network"; timeout: boolean }
  | { kind: "garbled" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function graphError(body: unknown): GraphError | null {
  if (!isRecord(body) || !isRecord(body.error)) return null;
  const { code, error_subcode: subcode, type } = body.error;
  return {
    code: typeof code === "number" ? code : null,
    subcode: typeof subcode === "number" ? subcode : null,
    type: typeof type === "string" ? type : null,
  };
}

/** One request. Never throws: the URL carries the token, so no fetch error text may travel on. */
async function call(http: Http, url: string, init: RequestInit = {}): Promise<Reply> {
  let response: Response;
  let text: string;
  try {
    response = await http(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    text = await response.text();
  } catch (error) {
    const name = typeof error === "object" && error !== null && "name" in error ? error.name : null;
    const timeout = name === "TimeoutError" || name === "AbortError";
    return { kind: "network", timeout };
  }
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) return { kind: "http", status: response.status, error: graphError(body) };
  return isRecord(body) ? { kind: "ok", text, body } : { kind: "garbled" };
}

/** Graph wraps some answers in data[]; the docs disagree with live answers, so take either. */
function first(body: Record<string, unknown>): Record<string, unknown> {
  const data = body.data;
  if (Array.isArray(data) && isRecord(data[0])) return data[0];
  return body;
}

/**
 * An id field as a string. Instagram ids can be longer than a double holds, so
 * a numeric id is read again from the raw text rather than trusted.
 */
function idOf(text: string, record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value === "string" && /^[A-Za-z0-9_]+$/.test(value)) return value;
  if (typeof value !== "number") return null;
  const raw = new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(text)?.[1];
  if (raw) return raw;
  return Number.isSafeInteger(value) ? String(value) : null;
}

interface Failure {
  retryable: boolean;
  code: string;
  error: string;
  /** The container is gone or unusable: forget it so the next run prepares a new one. */
  dead?: boolean;
  /** Instagram clearly refused (nothing was posted), as opposed to an unclear outcome. */
  definite?: boolean;
}

const AUTH: Failure = { retryable: false, code: "auth", error: "The Instagram connection has expired or was revoked. Connect the account again.", definite: true };
const PERMISSION: Failure = { retryable: false, code: "permission", error: "The account did not allow publishing. Connect it again and allow publishing.", definite: true };
const RATE_LIMITED: Failure = { retryable: true, code: "rate_limited", error: "Instagram is limiting requests right now." };
const SERVER: Failure = { retryable: true, code: "server_error", error: "Instagram had a problem on its side." };
const QUOTA: Failure = { retryable: true, code: "quota", error: "The account has reached Instagram's limit of posts in 24 hours.", definite: true };

const BY_SUBCODE: Record<number, Failure> = {
  460: AUTH,
  463: AUTH,
  467: AUTH,
  2207051: { retryable: false, code: "spam", error: "Instagram flagged this post as spam.", definite: true },
  2207050: { retryable: false, code: "account_restricted", error: "Instagram has restricted this account. Check the Instagram app.", definite: true },
  2207042: QUOTA,
  2207004: { retryable: false, code: "image_too_large", error: "An image is larger than Instagram's 8 MB limit.", definite: true },
  2207005: { retryable: false, code: "image_format", error: "Instagram accepts JPEG images only.", definite: true },
  2207009: { retryable: false, code: "image_ratio", error: "An image's shape is outside what Instagram accepts (4:5 to 1.91:1).", definite: true },
  2207010: { retryable: false, code: "caption_invalid", error: "Instagram refused the caption: it may be too long or have too many hashtags.", definite: true },
  2207028: { retryable: false, code: "carousel_count", error: "Instagram refused the number of images in the carousel.", definite: true },
  2207040: { retryable: false, code: "too_many_mentions", error: "The caption mentions more than 20 accounts.", definite: true },
  2207052: { retryable: false, code: "image_unreachable", error: "Instagram could not fetch an image from its address.", definite: true },
  2207006: { retryable: false, code: "media_not_found", error: "Instagram lost the prepared post. Try again to prepare it anew.", dead: true, definite: true },
  2207008: { retryable: true, code: "container_expired", error: "Instagram no longer had the prepared post; it will be prepared again.", dead: true, definite: true },
  2207020: { retryable: true, code: "media_expired", error: "The prepared media expired; it will be prepared again.", dead: true, definite: true },
  2207053: { retryable: true, code: "upload_failed", error: "Instagram could not prepare the media; it will be prepared again.", dead: true },
  2207001: SERVER,
  2207032: SERVER,
  2207003: { retryable: true, code: "image_timeout", error: "Instagram timed out fetching an image." },
  2207027: { retryable: true, code: "not_ready", error: "Instagram had not finished preparing the media.", definite: true },
};

const BY_CODE: Record<number, Failure> = {
  190: AUTH,
  102: AUTH,
  10: PERMISSION,
  36000: BY_SUBCODE[2207004]!,
  36001: BY_SUBCODE[2207005]!,
  36003: BY_SUBCODE[2207009]!,
  36004: BY_SUBCODE[2207010]!,
  9004: BY_SUBCODE[2207052]!,
  9: QUOTA,
  25: BY_SUBCODE[2207050]!,
  368: { retryable: false, code: "policy_block", error: "Instagram blocked this under its policies. Wait before trying again.", definite: true },
  9007: BY_SUBCODE[2207027]!,
  100: { retryable: false, code: "invalid_request", error: "Instagram refused the request as invalid.", definite: true },
  1: SERVER,
  2: SERVER,
  [-1]: SERVER,
  [-2]: SERVER,
  // Code 4 is throttling unless its subcode says spam (matched first).
  4: RATE_LIMITED,
  17: RATE_LIMITED,
  341: RATE_LIMITED,
  80002: RATE_LIMITED,
  24: { retryable: true, code: "container_missing", error: "Instagram could not find the prepared post; it will be prepared again.", dead: true },
};

/** Subcode first, then code, then the HTTP status (docs/platforms/instagram.md, errors). */
function classify(reply: Exclude<Reply, { kind: "ok" }>): Failure {
  if (reply.kind === "network") {
    return reply.timeout
      ? { retryable: true, code: "timeout", error: "Instagram did not answer in time." }
      : { retryable: true, code: "network", error: "Could not reach Instagram." };
  }
  if (reply.kind === "garbled") return { retryable: true, code: "bad_response", error: "Instagram sent an answer that could not be read." };
  const { status, error } = reply;
  const subcode = error?.subcode ?? null;
  const code = error?.code ?? null;
  if (subcode !== null && BY_SUBCODE[subcode]) return BY_SUBCODE[subcode];
  if (code !== null && BY_CODE[code]) return BY_CODE[code];
  if (code !== null && code >= 200 && code <= 299) return PERMISSION;
  if (status === 429) return RATE_LIMITED;
  if (status >= 500) return SERVER;
  if (status === 401 || status === 403) return AUTH;
  // Last, so throttling codes that share this type are matched above. Not a
  // sure refusal: an unknown code says too little to take finalSent back.
  if (error?.type === "OAuthException" && subcode === null) return { ...AUTH, definite: false };
  const detail = code !== null ? ` (error ${code}${subcode !== null ? `/${subcode}` : ""})` : "";
  return { retryable: false, code: "rejected", error: `Instagram refused the request${detail}.` };
}

/**
 * Whether a failure leaves the saved containers no use to a later Retry (which
 * keeps provider_state): a dead container, or any refusal other than the
 * connection, which a reconnect fixes without touching the media.
 */
function discards(failure: Failure): boolean {
  return failure.dead === true || (!failure.retryable && failure.code !== "auth" && failure.code !== "permission");
}

function failed(failure: Failure): PublishResult {
  // The 24-hour publishing limit frees up over time: wait an hour, not the usual backoff.
  const wait = failure.code === "quota" ? { retryAfterSec: 3600 } : {};
  return { status: "failed", retryable: failure.retryable, error: failure.error, code: failure.code, ...wait };
}

function post(token: string, fields: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...fields, access_token: token }).toString(),
  };
}

function get(path: string, query: Record<string, string>): string {
  return `${path}?${new URLSearchParams(query).toString()}`;
}

// ---------------------------------------------------------------------------
// Publishing

/** What earlier runs did, kept in provider_state. */
interface Progress {
  /** Carousel child containers, by image index. */
  children: string[];
  /** The container media_publish takes: the single image, or the carousel parent. */
  container: string | null;
  /** Containers already seen FINISHED. */
  finished: string[];
  /** An expired set of containers has already been prepared again once. */
  recreated: boolean;
  /** Status checks so far that found the media still processing. */
  polls: number;
  /** The published media, once media_publish has answered. */
  mediaId: string | null;
}

function readProgress(state: ProviderState): Progress {
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  return {
    children: strings(state.children),
    container: typeof state.container === "string" ? state.container : null,
    finished: strings(state.finished),
    recreated: state.recreated === true,
    polls: typeof state.polls === "number" ? state.polls : 0,
    mediaId: typeof state.mediaId === "string" ? state.mediaId : null,
  };
}

function toState(progress: Progress): ProviderState {
  return { ...progress };
}

/** Progress with the containers dropped, so the next run prepares new ones. */
function fresh(progress: Progress): Progress {
  return { ...progress, children: [], container: null, finished: [], polls: 0, mediaId: null };
}

function igUserId(account: SocialAccount): string {
  return typeof account.meta.igUserId === "string" ? account.meta.igUserId : account.externalId;
}

/** Fails when the account has used up its publishing allowance; reads the limit rather than assuming it. */
async function checkQuota(http: Http, igId: string, token: string): Promise<Failure | null> {
  const reply = await call(http, get(`${API}/${encodeURIComponent(igId)}/content_publishing_limit`, { fields: "quota_usage,config", access_token: token }));
  if (reply.kind !== "ok") return classify(reply);
  const row = first(reply.body);
  const usage = row.quota_usage;
  const total = isRecord(row.config) ? row.config.quota_total : undefined;
  // Without both numbers, carry on: Instagram still enforces the limit at media_publish.
  if (typeof usage !== "number" || typeof total !== "number" || usage < total) return null;
  return { ...QUOTA, error: `The account has reached Instagram's limit of ${total} posts in 24 hours. Publishing will be tried again later.` };
}

async function createContainer(http: Http, igId: string, token: string, fields: Record<string, string>): Promise<{ id: string } | Failure> {
  const reply = await call(http, `${API}/${encodeURIComponent(igId)}/media`, post(token, fields));
  if (reply.kind !== "ok") return classify(reply);
  const id = idOf(reply.text, reply.body, "id");
  return id ? { id } : classify({ kind: "garbled" });
}

type ContainerStatus = "FINISHED" | "IN_PROGRESS" | "ERROR" | "EXPIRED" | "PUBLISHED" | "UNKNOWN";

async function containerStatus(http: Http, id: string, token: string): Promise<{ status: ContainerStatus; detail: string | null } | Failure> {
  const reply = await call(http, get(`${API}/${encodeURIComponent(id)}`, { fields: "status_code,status", access_token: token }));
  if (reply.kind !== "ok") return classify(reply);
  const code = reply.body.status_code;
  const known: ContainerStatus[] = ["FINISHED", "IN_PROGRESS", "ERROR", "EXPIRED", "PUBLISHED"];
  const status = known.find((value) => value === code) ?? "UNKNOWN";
  return { status, detail: typeof reply.body.status === "string" ? reply.body.status : null };
}

/** An ERROR container's status text holds a subcode (its exact format is not documented). */
function containerError(detail: string | null): Failure {
  const subcode = Number(/\d{4,}/.exec(detail ?? "")?.[0]);
  const known = BY_SUBCODE[subcode];
  const base = known && !known.retryable ? known : { retryable: false, code: "media_error", error: "Instagram could not process the image." };
  return { ...base, dead: true, definite: true };
}

/** The post's address: the permalink field, else the shortcode, else the account's profile. */
async function permalinkOf(http: Http, mediaId: string, token: string, handle: string | null): Promise<string> {
  // A second read before falling back: the post is live either way.
  for (let tries = 0; tries < 2; tries++) {
    const reply = await call(http, get(`${API}/${encodeURIComponent(mediaId)}`, { fields: "id,permalink,shortcode", access_token: token }));
    if (reply.kind !== "ok") continue;
    const { permalink, shortcode } = reply.body;
    if (typeof permalink === "string" && permalink.startsWith("https://")) return permalink;
    if (typeof shortcode === "string" && /^[\w-]+$/.test(shortcode)) return `https://www.instagram.com/p/${shortcode}/`;
  }
  return handle ? `https://www.instagram.com/${encodeURIComponent(handle)}/` : "https://www.instagram.com/";
}

type Step = PublishResult | "expired";

async function run(account: SocialAccount, input: PublishInput, start: Progress, context: PublishContext): Promise<PublishResult> {
  const http = context.fetch;
  const token = account.tokens.accessToken;
  const igId = igUserId(account);
  let progress = start;
  const save = async (next: Progress) => {
    progress = next;
    await context.checkpoint(toState(next));
  };
  // Containers a Retry could not use are forgotten before failing, so it prepares new ones.
  const fail = async (failure: Failure): Promise<PublishResult> => {
    if (discards(failure) && (progress.container || progress.children.length > 0)) await save(fresh(progress));
    return failed(failure);
  };

  /** Checks containers not yet seen FINISHED; null when all are ready. */
  const awaitReady = async (ids: string[]): Promise<Step | null> => {
    let waiting = false;
    for (const id of ids) {
      if (progress.finished.includes(id)) continue;
      const result = await containerStatus(http, id, token);
      if ("retryable" in result) return fail(result);
      if (result.status === "FINISHED") progress = { ...progress, finished: [...progress.finished, id] };
      else if (result.status === "EXPIRED") return "expired";
      else if (result.status === "ERROR") return fail(containerError(result.detail));
      else if (result.status === "PUBLISHED") {
        return failed({ retryable: false, code: "needs_attention", error: "Instagram reports this post as already published. Check the account." });
      } else waiting = true;
    }
    if (!waiting) return null;
    if (progress.polls + 1 >= MAX_POLLS) {
      await save({ ...progress, polls: 0 });
      return failed({ retryable: true, code: "processing", error: "Instagram is taking a long time to prepare the images." });
    }
    progress = { ...progress, polls: progress.polls + 1 };
    return { status: "pending", state: toState(progress), retryAfterSec: POLL_SEC };
  };

  const caption: Record<string, string> = { caption: input.text };
  // Only on the post itself: Instagram rejects the label on carousel items.
  if (input.aiGenerated) caption.is_ai_generated = "true";

  const prepare = async (): Promise<Step> => {
    if (input.images.length > 1 && !progress.container) {
      for (let index = progress.children.length; index < input.images.length; index++) {
        const created = await createContainer(http, igId, token, { image_url: input.images[index]!.url, is_carousel_item: "true" });
        if (!("id" in created)) return fail(created);
        await save({ ...progress, children: [...progress.children, created.id] });
      }
      const children = await awaitReady(progress.children);
      if (children) return children;
      const parent = await createContainer(http, igId, token, { media_type: "CAROUSEL", children: progress.children.join(","), ...caption });
      if (!("id" in parent)) return fail(parent);
      await save({ ...progress, container: parent.id });
    } else if (!progress.container) {
      const created = await createContainer(http, igId, token, { image_url: input.images[0]!.url, ...caption });
      if (!("id" in created)) return fail(created);
      await save({ ...progress, container: created.id });
    }
    const container = progress.container!;
    const ready = await awaitReady([container]);
    if (ready) return ready;

    // From here the post may be live: a run that dies is not retried blindly.
    await context.checkpoint({ ...toState(progress), finalSent: true });
    const reply = await call(http, `${API}/${encodeURIComponent(igId)}/media_publish`, post(token, { creation_id: container }));
    if (reply.kind !== "ok") {
      const failure = classify(reply);
      // A clear refusal means nothing went out, so finalSent is taken back and
      // the usual retry rules apply. Anything less certain stays "may be live".
      if (reply.kind === "http" && reply.status >= 400 && reply.status < 500 && reply.status !== 429 && reply.error && failure.definite) {
        const kept = failure.code === "not_ready" ? { ...progress, finished: progress.finished.filter((id) => id !== container) } : progress;
        await save(discards(failure) ? fresh(kept) : kept);
      }
      return failed(failure);
    }
    const mediaId = idOf(reply.text, reply.body, "id");
    if (!mediaId) return failed({ retryable: true, code: "bad_response", error: "Instagram accepted the post but did not say which it was." });
    try {
      await context.checkpoint({ ...toState({ ...progress, mediaId }), finalSent: true });
    } catch {
      // The post is live; losing this note must not turn it into a failure.
    }
    return { status: "published", externalId: mediaId, permalink: await permalinkOf(http, mediaId, token, account.handle) };
  };

  const quota = await checkQuota(http, igId, token);
  if (quota) return failed(quota);
  let step = await prepare();
  if (step === "expired" && !progress.recreated) {
    // Containers last 24 hours; prepare them once more.
    await save({ ...fresh(progress), recreated: true });
    step = await prepare();
  }
  if (step === "expired") {
    await save(fresh(progress));
    return failed({ retryable: false, code: "expired", error: "Instagram discarded the prepared post before it was published." });
  }
  return step;
}

// ---------------------------------------------------------------------------
// Validation

const HASHTAG = /#[\p{L}\p{N}_]+/gu;
const MENTION = /(^|\s)@[\w.]+/g;

function validate(input: PublishInput): ValidationIssue[] {
  const limits = CHANNEL_LIMITS.instagram;
  const issues: ValidationIssue[] = [];
  const length = measure(input.text, limits.graphemes);
  if (length > limits.maxLength) {
    issues.push({ code: "text_too_long", params: { length, max: limits.maxLength }, message: `The text is ${length} characters; Instagram allows ${limits.maxLength}.` });
  }
  const max = limits.carousel?.max ?? 1;
  if (input.images.length === 0) issues.push({ code: "no_images", message: "Instagram needs at least one image." });
  else if (input.images.length > max) {
    issues.push({ code: "too_many_images", params: { count: input.images.length, max }, message: `Instagram takes up to ${max} images in one post; this one has ${input.images.length}.` });
  }
  // Tags typed into the caption count as well as the hashtag list.
  const tags = new Set([...input.hashtags, ...[...input.caption.matchAll(HASHTAG)].map((match) => match[0].slice(1))].map((tag) => tag.toLowerCase()));
  if (tags.size > limits.maxHashtags) {
    issues.push({ code: "too_many_hashtags", params: { count: tags.size, max: limits.maxHashtags }, message: `The post has ${tags.size} hashtags; Instagram posts here take up to ${limits.maxHashtags}.` });
  }
  if ([...input.text.matchAll(MENTION)].length > 20) issues.push({ code: "too_many_mentions", params: { max: 20 }, message: "Instagram allows up to 20 @mentions in a caption." });
  input.images.forEach((image, index) => {
    // Meta fetches each image itself, from a US-ASCII address.
    if (!/^https:\/\/[\x21-\x7e]+$/.test(image.url)) {
      issues.push({ code: "image_not_public", params: { image: index + 1 }, message: `Image ${index + 1} needs a public https address for Instagram.` });
    }
    const ratio = image.height > 0 ? image.width / image.height : 1;
    if (ratio < 0.8 - 0.01 || ratio > 1.91 + 0.01) {
      issues.push({ code: "image_shape", params: { image: index + 1 }, message: `Image ${index + 1} has a shape Instagram does not accept (4:5 to 1.91:1).` });
    }
  });
  return issues;
}

// ---------------------------------------------------------------------------
// Tokens

function expiry(body: Record<string, unknown>): Date {
  const seconds = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : LONG_LIVED_SEC;
  return new Date(Date.now() + seconds * 1000);
}

/** Long-lived tokens renew themselves; there is no separate refresh token. */
async function refreshToken(account: SocialAccount, context: { fetch: Http }): Promise<AccountTokens> {
  if (account.tokens.expiresAt && account.tokens.expiresAt.getTime() <= Date.now()) {
    throw new ReconnectError("The Instagram token has expired. Connect the account again.");
  }
  const reply = await call(context.fetch, get(`${GRAPH}/refresh_access_token`, { grant_type: "ig_refresh_token", access_token: account.tokens.accessToken }));
  if (reply.kind !== "ok") {
    const failure = classify(reply);
    if (failure.code === "auth" || failure.code === "permission") throw new ReconnectError("Instagram no longer accepts this connection. Connect the account again.");
    // Anything else may pass: the account stays connected and the next run tries again.
    throw new Error(`Could not renew the Instagram token: ${failure.error}`);
  }
  const accessToken = reply.body.access_token;
  if (typeof accessToken !== "string" || !accessToken) throw new Error("Could not renew the Instagram token: the answer had no token.");
  return { accessToken, refreshToken: null, expiresAt: expiry(reply.body) };
}

export const instagramAdapter: ChannelAdapter = {
  provider: "instagram",
  connectType: "oauth",
  refreshToken,
  validate,
  async publish(account, input, state, context) {
    const progress = readProgress(state);
    if (state.finalSent) {
      // Never send media_publish twice. With the media id, the post is known to be live.
      if (progress.mediaId) {
        return { status: "published", externalId: progress.mediaId, permalink: await permalinkOf(context.fetch, progress.mediaId, account.tokens.accessToken, account.handle) };
      }
      return failed({ retryable: false, code: "needs_attention", error: "The last attempt may already have published this post. Check the account before trying again." });
    }
    if (input.images.length === 0) return failed({ retryable: false, code: "no_images", error: "Instagram needs at least one image." });
    return run(account, input, progress, context);
  },
};

// ---------------------------------------------------------------------------
// Connecting

/** Fails connecting with text the person can act on, never with the request (it carries the secret). */
async function connectCall(http: Http, url: string, init?: RequestInit): Promise<{ text: string; body: Record<string, unknown> }> {
  const reply = await call(http, url, init);
  if (reply.kind === "ok") return { text: reply.text, body: reply.body };
  if (reply.kind === "network" || (reply.kind === "http" && (reply.status === 429 || reply.status >= 500))) {
    throw new ConnectError("Instagram is not answering right now. Try again in a few minutes.", "network");
  }
  if (reply.kind === "garbled") throw new ConnectError("Instagram sent an answer that could not be read. Try connecting again.", "failed");
  throw new ConnectError("Instagram did not accept the sign-in. Try connecting again.", "failed");
}

function permissionsOf(value: unknown): string[] | null {
  if (typeof value === "string") return value.split(",").map((scope) => scope.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.filter((scope): scope is string => typeof scope === "string");
  return null;
}

export const instagramOAuth: OAuthProvider = {
  provider: "instagram",
  pkce: false,
  credentials: { id: "INSTAGRAM_APP_ID", secret: "INSTAGRAM_APP_SECRET" },
  authorizeUrl({ clientId, redirectUri, state, analytics }) {
    const scopes = analytics ? [...new Set([...SCOPES, ...INSTAGRAM_ANALYTICS_SCOPES])] : SCOPES;
    const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: scopes.join(","), state });
    return `https://www.instagram.com/oauth/authorize?${query.toString()}`;
  },
  async exchange({ code, redirectUri, clientId, clientSecret, fetch: http }): Promise<ConnectedAccount[]> {
    // Instagram appends "#_" to the code in the redirect; it is not part of it.
    const form = new FormData();
    form.set("client_id", clientId);
    form.set("client_secret", clientSecret);
    form.set("grant_type", "authorization_code");
    form.set("redirect_uri", redirectUri);
    form.set("code", code.replace(/#_$/, ""));
    // multipart, as the docs' example sends it (urlencoded is not confirmed).
    const short = await connectCall(http, "https://api.instagram.com/oauth/access_token", { method: "POST", body: form });
    const granted = first(short.body);
    const shortToken = granted.access_token;
    if (typeof shortToken !== "string" || !shortToken) throw new ConnectError("Instagram did not return a token. Try connecting again.", "failed");
    const permissions = permissionsOf(granted.permissions);
    // People can untick a permission on Instagram's screen.
    if (permissions && !permissions.includes("instagram_business_content_publish")) {
      throw new ConnectError("Instagram did not grant permission to publish. Connect again and allow publishing.", "denied");
    }
    const tokenUserId = idOf(short.text, granted, "user_id");

    const long = await connectCall(http, get(`${GRAPH}/access_token`, { grant_type: "ig_exchange_token", client_secret: clientSecret, access_token: shortToken }));
    const accessToken = long.body.access_token;
    if (typeof accessToken !== "string" || !accessToken) throw new ConnectError("Instagram did not return a lasting token. Try connecting again.", "failed");
    const expiresAt = expiry(long.body);

    // /me's user_id is the professional account id the publishing calls take.
    const me = await connectCall(http, get(`${API}/me`, { fields: "user_id,username", access_token: accessToken }));
    const profile = first(me.body);
    const igUserIdValue = idOf(me.text, profile, "user_id");
    const username = profile.username;
    if (!igUserIdValue || typeof username !== "string" || !username) {
      throw new ConnectError("Instagram did not say which account connected. Try connecting again.", "failed");
    }
    return [
      {
        externalId: igUserIdValue,
        displayName: username,
        handle: username,
        tokens: { accessToken, refreshToken: null, expiresAt },
        scopes: permissions ?? SCOPES,
        meta: tokenUserId ? { igUserId: igUserIdValue, tokenUserId } : { igUserId: igUserIdValue },
      },
    ];
  },
};
