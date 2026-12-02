import { z } from "zod";
import type { AccountTokens, ChannelAdapter, ProviderState, PublishInput, PublishResult, SocialAccount, ValidationIssue } from "@/lib/channels/adapter";
import { ReconnectError } from "@/lib/channels/adapter";
import type { ConnectedAccount, OAuthProvider } from "@/lib/channels/connect";
import { ConnectError } from "@/lib/channels/connect";
import { measure } from "@/lib/channels/limits";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import { env } from "@/lib/env";

/**
 * LinkedIn, posting as a member on their personal profile (docs/platforms/linkedin.md):
 * images go up through the Images API first, then one Posts API request makes
 * the post public. The author is read from meta.authorUrn so organisation
 * pages can use the same code later.
 */

const API = "https://api.linkedin.com";
const OAUTH = "https://www.linkedin.com/oauth/v2";
/** The Posts and Images API version (202611 sunsets November 2027). */
export const LINKEDIN_VERSION = "202611";
export const LINKEDIN_SCOPES = ["openid", "profile", "w_member_social"];
const TIMEOUT_MS = 20_000;
const RECONNECT = "LinkedIn tokens last 60 days; connect the account again.";
// Images API rules: altText up to 4,086 characters, fewer than 36,152,320 pixels.
const MAX_ALT = 4086;
const MAX_PIXELS = 36_152_320;

type Failure = Extract<PublishResult, { status: "failed" }>;

const failed = (retryable: boolean, error: string, code: string): Failure => ({ status: "failed", retryable, error, code });

/**
 * LinkedIn's "little" text format reserves these characters even outside
 * markup, so each gets a backslash (the backslash itself included, in the same
 * pass). A # that starts a word stays bare: that is how a hashtag is written.
 */
export function littleText(text: string): string {
  return text.replace(/[\\|{}@[\]()<>#*_~]/g, "\\$&").replace(/(^|\s)\\#(?=[\p{L}\p{N}])/gu, "$1#");
}

function authorOf(account: SocialAccount): string {
  const urn = account.meta.authorUrn;
  return typeof urn === "string" && urn.startsWith("urn:li:") ? urn : `urn:li:person:${account.externalId}`;
}

function restHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Linkedin-Version": LINKEDIN_VERSION,
    "X-Restli-Protocol-Version": "2.0.0",
    "Content-Type": "application/json",
  };
}

/** Sends one request with its own timeout; a network error or timeout comes back as a retryable failure. */
async function send(http: typeof fetch, url: string, init: RequestInit): Promise<Response | Failure> {
  try {
    return await http(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return timedOut ? failed(true, "LinkedIn did not answer in time.", "timeout") : failed(true, "Could not reach LinkedIn.", "network");
  }
}

const isFailure = (value: Response | Failure): value is Failure => typeof value.status === "string";

async function readError(response: Response): Promise<{ message: string; code: string }> {
  try {
    const body: unknown = JSON.parse(await response.text());
    if (body && typeof body === "object") {
      const { message, code } = body as { message?: unknown; code?: unknown };
      return { message: typeof message === "string" ? message : "", code: typeof code === "string" ? code : "" };
    }
  } catch {
    // Not JSON: the status alone decides.
  }
  return { message: "", code: "" };
}

/** LinkedIn's own words, short and with the token taken out, for errors a person has to act on. */
function said(message: string, token: string): string {
  const clean = (token ? message.split(token).join("[token]") : message).replace(/\s+/g, " ").trim().slice(0, 200);
  return clean ? ` LinkedIn said: "${clean}"` : "";
}

/** Maps a non-2xx response to the job's outcome: worth retrying, or not until someone acts. */
async function failureFrom(response: Response, step: "upload" | "post", token: string): Promise<Failure> {
  return failureOf(response.status, await readError(response), step, token);
}

function failureOf(status: number, { message, code }: { message: string; code: string }, step: "upload" | "post", token: string): Failure {
  if (status === 401) return failed(false, "LinkedIn no longer accepts this account's sign-in. Connect the account again.", "reconnect");
  if (status === 429) return failed(true, "LinkedIn is limiting requests right now.", "rate_limited");
  // 409 CONFLICT is documented as "retry the request".
  if (status === 409) return failed(true, "LinkedIn was busy with a conflicting change.", "conflict");
  if (status >= 500) return failed(true, `LinkedIn had a problem on its side (HTTP ${status}).`, "server_error");
  if (status === 403) return failed(false, `LinkedIn refused the request; the app may be missing permission to post.${said(message, token)}`, "forbidden");
  if (status === 413) return failed(false, "LinkedIn refused an image because it is too large.", "image_too_large");
  if (status === 415) return failed(false, "LinkedIn refused an image because of its file type.", "image_type");
  if (status === 426) return failed(false, "This app uses a LinkedIn API version that is no longer active.", "api_version");
  if (status === 422 && step === "upload") return failed(false, `LinkedIn could not use an image.${said(message, token)}`, "invalid_media");
  if (status === 422) return failed(false, `LinkedIn refused the post.${said(message, token)}`, "rejected");
  if (status === 400 && code === "FIELD_LENGTH_TOO_LONG") return failed(false, "The text is too long for LinkedIn.", "text_too_long");
  if (status === 400) return failed(false, `LinkedIn refused the request as invalid.${said(message, token)}`, "invalid_post");
  return failed(false, `LinkedIn refused the request (HTTP ${status}).`, "failed");
}

const InitializeUpload = z.object({ value: z.object({ uploadUrl: z.url({ protocol: /^https$/ }), image: z.string().startsWith("urn:li:image:") }) });

/** Only LinkedIn's own hosts get the access token with the image bytes. */
function linkedinHost(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "linkedin.com" || host.endsWith(".linkedin.com");
}

/** Image URNs already uploaded by earlier attempts, in slide order. */
function uploadedImages(state: ProviderState): string[] {
  const images = state.images;
  return Array.isArray(images) && images.every((image): image is string => typeof image === "string") ? [...images] : [];
}

/** Uploads one image: reserve an image URN, then PUT the bytes to the address LinkedIn gives. */
async function uploadImage(http: typeof fetch, token: string, author: string, image: PublishInput["images"][number]): Promise<string | Failure> {
  const init = await send(http, `${API}/rest/images?action=initializeUpload`, {
    method: "POST",
    headers: restHeaders(token),
    body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
  });
  if (isFailure(init)) return init;
  if (!init.ok) return failureFrom(init, "upload", token);
  const parsed = InitializeUpload.safeParse(await init.json().catch(() => null));
  if (!parsed.success || !linkedinHost(parsed.data.value.uploadUrl)) {
    return failed(false, "LinkedIn answered the image upload in an unexpected way.", "bad_response");
  }
  let bytes: Uint8Array;
  try {
    bytes = await image.bytes();
  } catch {
    return failed(true, "The image could not be read.", "image_read");
  }
  // The Images API wants the bearer token on the upload too (unlike video).
  // Content-Type here is not specified by the docs; the image's own type is sent.
  const put = await send(http, parsed.data.value.uploadUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": image.mime },
    body: bytes as BodyInit,
  });
  if (isFailure(put)) return put;
  if (!put.ok) return failureFrom(put, "upload", token);
  return parsed.data.value.image;
}

function mediaOf(urn: string, alt: string): { id: string; altText?: string } {
  const altText = alt.trim().slice(0, MAX_ALT);
  return altText ? { id: urn, altText } : { id: urn };
}

export const linkedinAdapter: ChannelAdapter = {
  provider: "linkedin",
  connectType: "oauth",

  async refreshToken(account, { fetch: http }) {
    // Programmatic refresh is for approved partners only; everyone else signs in again.
    const { refreshToken, refreshExpiresAt } = account.tokens;
    if (!refreshToken || (refreshExpiresAt && refreshExpiresAt.getTime() <= Date.now())) throw new ReconnectError(RECONNECT);
    const { LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET } = env();
    if (!LINKEDIN_CLIENT_ID || !LINKEDIN_CLIENT_SECRET) throw new Error("LinkedIn is not set up: its client id and secret are missing.");
    let response: Response;
    try {
      response = await http(`${OAUTH}/accessToken`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: LINKEDIN_CLIENT_ID, client_secret: LINKEDIN_CLIENT_SECRET }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new Error("Could not reach LinkedIn to renew the token.");
    }
    // 400 invalid_request: the refresh token is invalid, expired or revoked.
    if (response.status === 400 || response.status === 401) throw new ReconnectError(RECONNECT);
    if (!response.ok) throw new Error(`LinkedIn could not renew the token (HTTP ${response.status}).`);
    const parsed = TokenResponse.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new Error("LinkedIn answered the token renewal in an unexpected way.");
    // Refresh tokens do not rotate: keep the original when none comes back.
    return tokensFrom(parsed.data, { refreshToken, refreshExpiresAt: refreshExpiresAt ?? null });
  },

  validate(post) {
    const limits = CHANNEL_LIMITS.linkedin;
    const issues: ValidationIssue[] = [];
    // The limit applies to the text as written, before LinkedIn's escaping.
    const length = measure(post.text, limits.graphemes);
    if (length > limits.maxLength) {
      issues.push({ code: "text_too_long", params: { length, max: limits.maxLength }, message: `The text is ${length.toLocaleString("en")} characters; LinkedIn allows ${limits.maxLength.toLocaleString("en")}.` });
    }
    const maxImages = limits.carousel?.max ?? 1;
    if (post.images.length === 0) issues.push({ code: "no_images", message: "There is no image to post." });
    else if (post.images.length > maxImages) {
      issues.push({ code: "too_many_images", params: { count: post.images.length, max: maxImages }, message: `LinkedIn takes at most ${maxImages} images in one post; this one has ${post.images.length}.` });
    }
    if (post.hashtags.length > limits.maxHashtags) {
      issues.push({ code: "too_many_hashtags", params: { count: post.hashtags.length, max: limits.maxHashtags }, message: `Use at most ${limits.maxHashtags} hashtags on LinkedIn; this post has ${post.hashtags.length}.` });
    }
    if (post.images.some((image) => image.width * image.height >= MAX_PIXELS)) {
      issues.push({ code: "image_too_many_pixels", message: "An image has too many pixels for LinkedIn." });
    }
    return issues;
  },

  async publish(account, post, state, context) {
    // The create request may already have gone out; never send it again. Its URN, once saved, proves it did.
    if (typeof state.postUrn === "string" && /^urn:li:(?:share|ugcPost):\d+$/.test(state.postUrn)) return published(state.postUrn);
    if (state.finalSent) return failed(false, "An earlier attempt already sent this post. Check the account before trying again.", "needs_attention");
    const token = account.tokens.accessToken;
    if (account.tokens.expiresAt && account.tokens.expiresAt.getTime() <= Date.now()) return failed(false, RECONNECT, "reconnect");
    if (post.images.length === 0) return failed(false, "There is no image to post.", "no_images");
    const author = authorOf(account);

    // Upload what earlier attempts did not, saving each image URN as it lands.
    const images = uploadedImages(state).slice(0, post.images.length);
    let progress: ProviderState = { ...state, images };
    for (const image of post.images.slice(images.length)) {
      const urn = await uploadImage(context.fetch, token, author, image);
      if (typeof urn !== "string") return urn;
      images.push(urn);
      progress = { ...progress, images: [...images] };
      await context.checkpoint(progress);
    }

    // One image is a media post; 2 to 20 make a multi-image post.
    const media = images.map((urn, index) => mediaOf(urn, post.images[index]?.alt ?? ""));
    const [single] = media;
    const content = media.length === 1 && single ? { media: single } : { multiImage: { images: media } };
    const body = {
      author,
      commentary: littleText(post.text),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content,
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    };

    // From here the post may be live even if the answer never arrives.
    await context.checkpoint({ ...progress, finalSent: true });
    const response = await send(context.fetch, `${API}/rest/posts`, { method: "POST", headers: restHeaders(token), body: JSON.stringify(body) });
    if (isFailure(response)) return response;
    if (!response.ok) {
      const error = await readError(response);
      // Reported by others, not LinkedIn's docs: identical content is refused
      // with the URN of the post already live, so it counts as published.
      const duplicate = response.status === 422 ? error.message.match(/duplicate of (urn:li:(?:share|ugcPost):\d+)/)?.[1] : undefined;
      if (duplicate) return published(duplicate);
      // A 4xx is a clear refusal: nothing was created, so the usual retry,
      // reconnect and failure rules apply. A 5xx or no answer stays "may be live".
      if (response.status < 500) await context.checkpoint({ ...progress, finalSent: false });
      return failureOf(response.status, error, "post", token);
    }
    const urn = response.headers.get("x-restli-id");
    if (!urn) return failed(false, "LinkedIn accepted the post but did not say which post it is. Check the account.", "no_post_id");
    try {
      await context.checkpoint({ ...progress, finalSent: true, postUrn: urn });
    } catch {
      // The post is live; losing this note must not turn it into a failure.
    }
    return published(urn);
  },
};

function published(urn: string): PublishResult {
  return { status: "published", externalId: urn, permalink: `https://www.linkedin.com/feed/update/${urn}/` };
}

const TokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  scope: z.string().optional(),
  refresh_token: z.string().min(1).optional(),
  refresh_token_expires_in: z.number().positive().optional(),
});

function tokensFrom(data: z.infer<typeof TokenResponse>, keep: { refreshToken: string | null; refreshExpiresAt: Date | null }): AccountTokens {
  const now = Date.now();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? keep.refreshToken,
    expiresAt: new Date(now + data.expires_in * 1000),
    refreshExpiresAt: data.refresh_token_expires_in ? new Date(now + data.refresh_token_expires_in * 1000) : keep.refreshExpiresAt,
  };
}

const UserInfo = z.object({ sub: z.string().min(1), name: z.string().optional(), given_name: z.string().optional(), family_name: z.string().optional() });

export const linkedinOAuth: OAuthProvider = {
  provider: "linkedin",
  // PKCE exists only for native apps with loopback redirects; a web app uses state and the secret.
  pkce: false,
  credentials: { id: "LINKEDIN_CLIENT_ID", secret: "LINKEDIN_CLIENT_SECRET" },

  authorizeUrl({ clientId, redirectUri, state }) {
    const params = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, state, scope: LINKEDIN_SCOPES.join(" ") });
    // The docs show the scope list with %20 between scopes.
    return `${OAUTH}/authorization?${params.toString().replace(/\+/g, "%20")}`;
  },

  async exchange({ code, redirectUri, clientId, clientSecret, fetch: http }): Promise<ConnectedAccount[]> {
    let response: Response;
    try {
      response = await http(`${OAUTH}/accessToken`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ConnectError("Could not reach LinkedIn. Try again.", "network");
    }
    if (response.status === 429 || response.status >= 500) throw new ConnectError("LinkedIn is not answering right now. Try again in a moment.", "network");
    if (!response.ok) throw new ConnectError("LinkedIn did not accept the sign-in. Try connecting again.", "failed");
    const token = TokenResponse.safeParse(await response.json().catch(() => null));
    if (!token.success) throw new ConnectError("LinkedIn answered the sign-in in an unexpected way.", "failed");
    // LinkedIn has listed granted scopes with commas; split on either.
    const scopes = token.data.scope ? token.data.scope.split(/[\s,]+/).filter(Boolean) : LINKEDIN_SCOPES;
    if (!scopes.includes("w_member_social")) throw new ConnectError("LinkedIn did not grant permission to post. Connect again and allow posting.", "denied");

    // userinfo is the OpenID endpoint: bearer only, no version headers.
    let me: Response;
    try {
      me = await http(`${API}/v2/userinfo`, { headers: { Authorization: `Bearer ${token.data.access_token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ConnectError("Could not reach LinkedIn. Try again.", "network");
    }
    if (me.status === 429 || me.status >= 500) throw new ConnectError("LinkedIn is not answering right now. Try again in a moment.", "network");
    const info = me.ok ? UserInfo.safeParse(await me.json().catch(() => null)) : null;
    if (!info?.success) throw new ConnectError("LinkedIn did not say who signed in. Try connecting again.", "failed");
    const { sub, name, given_name, family_name } = info.data;
    return [
      {
        externalId: sub,
        displayName: name?.trim() || [given_name, family_name].filter(Boolean).join(" ") || "LinkedIn member",
        // Neither userinfo nor these scopes give a vanity name.
        handle: null,
        tokens: tokensFrom(token.data, { refreshToken: null, refreshExpiresAt: null }),
        scopes,
        meta: { authorUrn: `urn:li:person:${sub}` },
      },
    ];
  },
};
