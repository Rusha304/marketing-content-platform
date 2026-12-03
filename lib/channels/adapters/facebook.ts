import { z } from "zod";
import type { ChannelAdapter, ProviderState, PublishContext, PublishResult, SocialAccount, ValidationIssue } from "@/lib/channels/adapter";
import { FACEBOOK_ANALYTICS_SCOPES } from "@/lib/channels/analytics/graph";
import { ConnectError, type ConnectedAccount, type OAuthProvider } from "@/lib/channels/connect";
import { measure } from "@/lib/channels/limits";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";

/**
 * Facebook Page posts through the Graph API, as described in
 * docs/platforms/facebook.md. Publishing is synchronous: one photo is one
 * request; several photos are uploaded unpublished, then attached to one feed
 * post. The version goes in the path; there is no version header.
 */

export const GRAPH_VERSION = "v27.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const DIALOG = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;
const TIMEOUT_MS = 20_000;
/** The minimal set for posting to a Page; pages_manage_posts depends on the other two. */
export const FACEBOOK_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"] as const;
/** /me/accounts pages are followed at most this far, so a bad cursor cannot loop forever. */
const MAX_PAGE_LISTS = 10;

interface Failure {
  retryable: boolean;
  error: string;
  code: string;
  /** Facebook clearly refused the request, so nothing was posted. */
  definite: boolean;
}

type Reply = { ok: true; body: unknown } | { ok: false; failure: Failure };

const GraphError = z.object({
  error: z.object({
    code: z.number().optional(),
    error_subcode: z.number().optional(),
    is_transient: z.boolean().optional(),
  }),
});
const PhotoReply = z.object({ id: z.string().min(1), post_id: z.string().min(1).optional() });
const FeedReply = z.object({ id: z.string().min(1) });
const PermalinkReply = z.object({ permalink_url: z.string().startsWith("https://") });

// Codes 4, 17, 32, 613 and 80001 are throttling; 1, 2 and 341 are Facebook's own trouble.
const THROTTLED = new Set([4, 17, 32, 613, 80001]);
const TEMPORARY = new Set([1, 2, 341]);

const MESSAGES = {
  reconnect: "Facebook no longer accepts this Page's connection. Connect the Page again.",
  policy: "Facebook blocked this post for now under its policies. Check the Page, wait a while, then try again.",
  rate_limited: "Facebook is limiting how often this Page can post right now.",
  unavailable: "Facebook had a temporary problem.",
  network: "Facebook did not answer in time.",
  permission: "This app is not allowed to post to the Page. Connect the Page again and allow posting.",
  invalid_media: "Facebook could not use the image. Export the images again, then try again.",
  invalid_post: "Facebook did not accept the post's content.",
  duplicate: "Facebook refused this post because it repeats a recent post on the Page. Change the text, then try again.",
  link_failed: "Facebook could not read the link in the post. Check the link, then try again.",
  rejected: "Facebook refused the post.",
  unexpected_response: "Facebook sent an answer this app did not expect.",
} as const;

type FailureCode = keyof typeof MESSAGES;

function failure(code: FailureCode, retryable: boolean, definite: boolean): Failure {
  return { code, retryable, definite, error: MESSAGES[code] };
}

/**
 * Turns a Graph error into a readable failure. The error code decides first,
 * whatever the HTTP status; the status only counts when there is no known code.
 * Facebook's own message is never passed on, so no request detail leaks.
 */
function mapGraphError(status: number, body: unknown): Failure {
  const parsed = GraphError.safeParse(body);
  const code = parsed.success ? parsed.data.error.code : undefined;
  const transient = parsed.success && parsed.data.error.is_transient === true;
  // A 429, or a 4xx with a code, is a refusal; codes 1 and 2 say Facebook itself is unsure.
  const definite = status === 429 || (status >= 400 && status < 500 && code !== undefined && code !== 1 && code !== 2);
  if (code === 190 || code === 102) return failure("reconnect", false, definite);
  // A policy block lifts on its own, but retrying quickly extends it.
  if (code === 368) return failure("policy", false, definite);
  if (code !== undefined && THROTTLED.has(code)) return failure("rate_limited", true, definite);
  if ((code !== undefined && TEMPORARY.has(code)) || transient) return failure("unavailable", true, definite);
  if (code === 324) return failure("invalid_media", false, definite);
  if (code === 506) return failure("duplicate", false, definite);
  if (code === 1609005) return failure("link_failed", false, definite);
  if (code === 10 || code === 283 || (code !== undefined && code >= 200 && code <= 299)) return failure("permission", false, definite);
  if (code === 100) return failure("invalid_post", false, definite);
  if (status === 429) return failure("rate_limited", true, definite);
  if (status >= 500) return failure("unavailable", true, definite);
  return failure("rejected", false, definite);
}

/** One Graph request: form-encoded POST when there is a form, else GET. Never throws. */
async function call(http: typeof fetch, url: string, form?: Record<string, string>): Promise<Reply> {
  let response: Response;
  try {
    response = form
      ? await http(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(form).toString(),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      : await http(url, { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    // A timeout or a dropped connection: the request may or may not have arrived.
    return { ok: false, failure: failure("network", true, false) };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return { ok: true, body };
  return { ok: false, failure: mapGraphError(response.status, body) };
}

function failed(problem: Failure): PublishResult {
  return { status: "failed", retryable: problem.retryable, error: problem.error, code: problem.code };
}

function pageOf(account: SocialAccount): string {
  const fromMeta = account.meta.pageId;
  return typeof fromMeta === "string" && fromMeta ? fromMeta : account.externalId;
}

/** Photo ids an earlier attempt uploaded, in image order. */
function savedPhotoIds(state: ProviderState): string[] {
  const ids: unknown = state.photoIds;
  if (!Array.isArray(ids)) return [];
  const list: unknown[] = ids;
  return list.every((id): id is string => typeof id === "string" && id.length > 0) ? list : [];
}

/** The post is live: read its address, falling back to the documented one. */
async function finish(http: typeof fetch, token: string, postId: string): Promise<PublishResult> {
  const query = new URLSearchParams({ fields: "permalink_url", access_token: token });
  const reply = await call(http, `${GRAPH}/${encodeURIComponent(postId)}?${query}`);
  const parsed = reply.ok ? PermalinkReply.safeParse(reply.body) : null;
  const permalink = parsed?.success ? parsed.data.permalink_url : `https://www.facebook.com/${encodeURIComponent(postId)}`;
  return { status: "published", externalId: postId, permalink };
}

/**
 * Sends the request that makes the post public, once. finalSent is saved
 * first; it is cleared again only when Facebook clearly refused, so a retry
 * can send it again without risking a duplicate.
 */
async function sendFinal(
  context: PublishContext,
  state: ProviderState,
  token: string,
  url: string,
  form: Record<string, string>,
  readPostId: (body: unknown) => string | null,
): Promise<PublishResult> {
  await context.checkpoint({ ...state, finalSent: true });
  const reply = await call(context.fetch, url, form);
  if (!reply.ok) {
    if (reply.failure.definite) await context.checkpoint({ ...state, finalSent: false });
    return failed(reply.failure);
  }
  const postId = readPostId(reply.body);
  // It may be live without an id to show for it: finalSent stays, so someone checks.
  if (!postId) return failed(failure("unexpected_response", false, false));
  try {
    await context.checkpoint({ ...state, finalSent: true, postId });
  } catch {
    // The post is live; a lost note of its id must not turn it into a failure.
  }
  return finish(context.fetch, token, postId);
}

export const facebookAdapter: ChannelAdapter = {
  provider: "facebook",
  connectType: "oauth",
  // Page tokens taken from a long-lived user token do not expire and Facebook
  // has no refresh token, so there is no refreshToken method.

  validate(post) {
    const limits = CHANNEL_LIMITS.facebook;
    const issues: ValidationIssue[] = [];
    const length = measure(post.text, limits.graphemes);
    if (length > limits.maxLength) {
      issues.push({ code: "text_too_long", params: { length, max: limits.maxLength }, message: `The text is ${length} characters long; Facebook posts take up to ${limits.maxLength}.` });
    }
    if (post.images.length === 0) issues.push({ code: "no_images", message: "There is no image to post." });
    // The app posts one image to Facebook until specs.ts allows more (the photo maximum is unverified).
    const maxImages = limits.carousel?.max ?? 1;
    if (post.images.length > maxImages) {
      issues.push({
        code: "too_many_images",
        params: { count: post.images.length, max: maxImages },
        message: maxImages === 1 ? "Facebook posts from this app take one image." : `Facebook posts from this app take up to ${maxImages} images.`,
      });
    }
    if (post.hashtags.length > limits.maxHashtags) {
      issues.push({ code: "too_many_hashtags", params: { count: post.hashtags.length, max: limits.maxHashtags }, message: `There are ${post.hashtags.length} hashtags; Facebook posts take up to ${limits.maxHashtags}.` });
    }
    return issues;
  },

  async publish(account, post, state, context) {
    const token = account.tokens.accessToken;
    const page = encodeURIComponent(pageOf(account));
    // A run that already posted only needs the address.
    if (typeof state.postId === "string" && state.postId) return finish(context.fetch, token, state.postId);
    if (state.finalSent) {
      return {
        status: "failed",
        retryable: false,
        error: "An earlier attempt may have published this post. Check the Page before trying again.",
        code: "needs_attention",
      };
    }
    const [first] = post.images;
    if (!first) return { status: "failed", retryable: false, error: "There is no image to post.", code: "no_images" };
    const alt = (image: { alt: string }): Record<string, string> => (image.alt.trim() ? { alt_text_custom: image.alt } : {});

    if (post.images.length === 1) {
      // `caption`, not `message`: the brief says message is deprecated on /photos.
      return sendFinal(
        context,
        state,
        token,
        `${GRAPH}/${page}/photos`,
        { url: first.url, caption: post.text, published: "true", ...alt(first), access_token: token },
        (body) => {
          const parsed = PhotoReply.safeParse(body);
          // The Page post's id, not the photo's; the photo id is the fallback.
          return parsed.success ? (parsed.data.post_id ?? parsed.data.id) : null;
        },
      );
    }

    const photoIds = savedPhotoIds(state).slice(0, post.images.length);
    let current: ProviderState = { ...state, photoIds: [...photoIds] };
    for (const image of post.images.slice(photoIds.length)) {
      const reply = await call(context.fetch, `${GRAPH}/${page}/photos`, {
        url: image.url,
        published: "false",
        ...alt(image),
        access_token: token,
      });
      if (!reply.ok) return failed(reply.failure);
      const parsed = PhotoReply.safeParse(reply.body);
      if (!parsed.success) return failed(failure("unexpected_response", false, false));
      photoIds.push(parsed.data.id);
      current = { ...current, photoIds: [...photoIds] };
      await context.checkpoint(current);
    }

    const attached = Object.fromEntries(photoIds.map((id, index) => [`attached_media[${index}]`, JSON.stringify({ media_fbid: id })]));
    return sendFinal(
      context,
      current,
      token,
      `${GRAPH}/${page}/feed`,
      { message: post.text, ...attached, access_token: token },
      (body) => {
        const parsed = FeedReply.safeParse(body);
        return parsed.success ? parsed.data.id : null;
      },
    );
  },
};

// Connecting

const TokenReply = z.object({ access_token: z.string().min(1) });
const MeReply = z.object({ id: z.string().regex(/^\d{1,30}$/) });
const PermissionsReply = z.object({ data: z.array(z.object({ permission: z.string(), status: z.string() })) });
const AccountsReply = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      access_token: z.string().optional(),
      tasks: z.array(z.string()).optional(),
    }),
  ),
  paging: z.object({ next: z.string().optional() }).optional(),
});

/** A GET during connection; the URLs hold the code and secrets, so they never reach a message. */
async function connectGet<T>(http: typeof fetch, url: string, schema: z.ZodType<T>): Promise<T> {
  let response: Response;
  try {
    response = await http(url, { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new ConnectError("Could not reach Facebook. Try connecting again.", "network");
  }
  if (response.status === 429 || response.status >= 500) {
    throw new ConnectError("Facebook is not answering right now. Try connecting again in a few minutes.", "network");
  }
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!response.ok || !parsed.success) throw new ConnectError("Facebook did not accept the connection. Try connecting again.", "failed");
  return parsed.data;
}

function graphUrl(path: string, params: Record<string, string>): string {
  return `${GRAPH}/${path}?${new URLSearchParams(params)}`;
}

/** Builds the Facebook connection; `configId` switches to Facebook Login for Business. */
export function createFacebookOAuth(options: { configId?: string } = {}): OAuthProvider {
  return {
    provider: "facebook",
    pkce: false,
    credentials: { id: "META_APP_ID", secret: "META_APP_SECRET" },

    authorizeUrl({ clientId, redirectUri, state, analytics }) {
      const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state, response_type: "code" });
      // Login for Business takes a configuration instead of scopes, and Meta says not to send both:
      // there the configuration itself must include read_insights.
      if (options.configId) params.set("config_id", options.configId);
      else params.set("scope", (analytics ? [...new Set([...FACEBOOK_SCOPES, ...FACEBOOK_ANALYTICS_SCOPES])] : FACEBOOK_SCOPES).join(","));
      return `${DIALOG}?${params}`;
    },

    async exchange({ code, redirectUri, clientId, clientSecret, fetch: http }) {
      const short = await connectGet(
        http,
        graphUrl("oauth/access_token", { client_id: clientId, redirect_uri: redirectUri, client_secret: clientSecret, code }),
        TokenReply,
      );
      // Page tokens only stop expiring when read with a long-lived user token.
      const long = await connectGet(
        http,
        graphUrl("oauth/access_token", {
          grant_type: "fb_exchange_token",
          client_id: clientId,
          client_secret: clientSecret,
          fb_exchange_token: short.access_token,
        }),
        TokenReply,
      );
      const userToken = long.access_token;

      const permissions = await connectGet(http, graphUrl("me/permissions", { access_token: userToken }), PermissionsReply);
      const scopes = permissions.data.filter((entry) => entry.status === "granted").map((entry) => entry.permission);
      if (!scopes.includes("pages_manage_posts")) {
        throw new ConnectError("Facebook was not allowed to let this app post to your Pages. Connect again and allow posting.", "denied");
      }

      // Meta's removal callbacks name the person, not a Page, so each Page row keeps who connected it.
      const me = await connectGet(http, graphUrl("me", { fields: "id", access_token: userToken }), MeReply);

      const pages: ConnectedAccount[] = [];
      let next: string | undefined = graphUrl("me/accounts", { fields: "id,name,access_token,tasks", access_token: userToken });
      for (let read = 0; next && read < MAX_PAGE_LISTS; read++) {
        const list: z.infer<typeof AccountsReply> = await connectGet(http, next, AccountsReply);
        for (const page of list.data) {
          // Only Pages the person may post to.
          if (!page.access_token || !page.tasks?.includes("CREATE_CONTENT")) continue;
          pages.push({
            externalId: page.id,
            displayName: page.name,
            handle: null,
            tokens: { accessToken: page.access_token, refreshToken: null, expiresAt: null },
            scopes,
            meta: { pageId: page.id, userId: me.id },
          });
        }
        // The next cursor carries the user token, so it is only followed to Graph itself.
        const cursor = list.paging?.next;
        next = cursor?.startsWith("https://graph.facebook.com/") ? cursor : undefined;
      }
      if (pages.length === 0) {
        throw new ConnectError("No Facebook Page you can post to was shared. Connect again and choose a Page you manage.", "no_pages");
      }
      return pages;
    },
  };
}

export const facebookOAuth: OAuthProvider = createFacebookOAuth();
