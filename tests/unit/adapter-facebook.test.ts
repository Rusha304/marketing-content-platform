import { describe, expect, it } from "vitest";
import type { ProviderState, PublishContext, PublishImage, PublishInput, SocialAccount } from "@/lib/channels/adapter";
import { createFacebookOAuth, facebookAdapter, facebookOAuth } from "@/lib/channels/adapters/facebook";
import { ConnectError } from "@/lib/channels/connect";

const GRAPH = "https://graph.facebook.com/v27.0";
const TOKEN = "PAGE-TOKEN-SECRET";
const FORM = "application/x-www-form-urlencoded";

type Scripted = { status?: number; body?: unknown } | "network" | "timeout";

interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  signal: AbortSignal | null;
}

type Event = { kind: "request"; url: string } | { kind: "checkpoint"; state: ProviderState };

/** A fetch that records every request and answers from a script, in order. */
function fakeFetch(script: Scripted[], events: Event[] = []) {
  const requests: Recorded[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push({
      method: init?.method ?? "GET",
      url,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? init.body : null,
      signal: init?.signal ?? null,
    });
    events.push({ kind: "request", url });
    const next = script.shift();
    if (!next) throw new Error(`Unscripted request ${url}`);
    if (next === "network") throw new TypeError("fetch failed");
    if (next === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return new Response(next.body === undefined ? "not json" : JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetcher, requests };
}

function setup(script: Scripted[]) {
  const events: Event[] = [];
  const { fetcher, requests } = fakeFetch(script, events);
  const checkpoints: ProviderState[] = [];
  const saved: unknown[] = [];
  const context: PublishContext = {
    fetch: fetcher,
    checkpoint: async (state) => {
      checkpoints.push(state);
      events.push({ kind: "checkpoint", state });
    },
    saveTokens: async (tokens) => {
      saved.push(tokens);
    },
  };
  return { context, requests, checkpoints, events, saved };
}

const account: SocialAccount = {
  id: "acc-1",
  provider: "facebook",
  externalId: "1001",
  displayName: "Test Page",
  handle: null,
  meta: { pageId: "1001" },
  tokens: { accessToken: TOKEN, refreshToken: null, expiresAt: null },
};

const image = (name: string, alt = `Alt ${name}`): PublishImage => ({
  url: `https://cdn.example.test/${name}.jpg`,
  bytes: async () => new Uint8Array(),
  mime: "image/jpeg",
  width: 1080,
  height: 1080,
  alt,
});

const input = (images: PublishImage[], extra: Partial<PublishInput> = {}): PublishInput => ({
  channel: "facebook",
  language: "en",
  text: "Spring sale\n#sale #spring\nhttps://shop.example.test",
  caption: "Spring sale",
  hashtags: ["sale", "spring"],
  link: "https://shop.example.test",
  images,
  aiGenerated: false,
  ...extra,
});

const form = (request: Recorded) => Object.fromEntries(new URLSearchParams(request.body ?? ""));
const query = (request: Recorded) => Object.fromEntries(new URL(request.url).searchParams);
const path = (request: Recorded) => {
  const url = new URL(request.url);
  return `${url.origin}${url.pathname}`;
};
const permalinkReply = (id: string) => ({ body: { permalink_url: `https://www.facebook.com/test/posts/${id}`, id } });

/** The checkpoint saved just before the request to `url`, which must be the event right before it. */
function checkpointBefore(events: Event[], url: string): ProviderState | null {
  const index = events.findIndex((event) => event.kind === "request" && event.url.startsWith(url));
  const before = events[index - 1];
  return before?.kind === "checkpoint" ? before.state : null;
}

describe("facebook publish: one image", () => {
  it("posts the photo with its caption in one request, then reads the permalink", async () => {
    const { context, requests, checkpoints, events } = setup([{ body: { id: "photo-1", post_id: "1001_2002" } }, permalinkReply("2002")]);
    const result = await facebookAdapter.publish(account, input([image("a")]), {}, context);

    expect(result).toEqual({ status: "published", externalId: "1001_2002", permalink: "https://www.facebook.com/test/posts/2002" });
    expect(requests).toHaveLength(2);
    const [post, read] = requests;
    expect(post?.method).toBe("POST");
    expect(post?.url).toBe(`${GRAPH}/1001/photos`);
    expect(post?.headers["content-type"]).toBe(FORM);
    expect(post?.headers.authorization).toBeUndefined();
    expect(form(post!)).toEqual({
      url: "https://cdn.example.test/a.jpg",
      caption: "Spring sale\n#sale #spring\nhttps://shop.example.test",
      published: "true",
      alt_text_custom: "Alt a",
      access_token: TOKEN,
    });
    expect(read?.method).toBe("GET");
    expect(path(read!)).toBe(`${GRAPH}/1001_2002`);
    expect(query(read!)).toEqual({ fields: "permalink_url", access_token: TOKEN });
    for (const request of requests) expect(request.signal).toBeInstanceOf(AbortSignal);

    expect(checkpointBefore(events, `${GRAPH}/1001/photos`)).toEqual({ finalSent: true });
    expect(checkpoints).toEqual([{ finalSent: true }, { finalSent: true, postId: "1001_2002" }]);
  });

  it("leaves out alt text when there is none, and falls back to the photo id without a post id", async () => {
    const { context, requests } = setup([{ body: { id: "photo-1" } }, permalinkReply("photo-1")]);
    const result = await facebookAdapter.publish(account, input([image("a", " ")]), {}, context);
    expect(form(requests[0]!)).not.toHaveProperty("alt_text_custom");
    expect(result).toMatchObject({ status: "published", externalId: "photo-1" });
  });

  it("uses the Page id from meta, else the account's external id", async () => {
    const { context, requests } = setup([{ body: { id: "p", post_id: "9_1" } }, permalinkReply("1")]);
    await facebookAdapter.publish({ ...account, externalId: "9", meta: {} }, input([image("a")]), {}, context);
    expect(requests[0]?.url).toBe(`${GRAPH}/9/photos`);
  });
});

describe("facebook publish: several images", () => {
  it("uploads each photo unpublished, then posts them together to the feed", async () => {
    const { context, requests, checkpoints, events } = setup([
      { body: { id: "p1" } },
      { body: { id: "p2" } },
      { body: { id: "p3" } },
      { body: { id: "1001_3003" } },
      permalinkReply("3003"),
    ]);
    const result = await facebookAdapter.publish(account, input([image("a"), image("b"), image("c")]), {}, context);

    expect(result).toEqual({ status: "published", externalId: "1001_3003", permalink: "https://www.facebook.com/test/posts/3003" });
    expect(requests.map((request) => `${request.method} ${path(request)}`)).toEqual([
      `POST ${GRAPH}/1001/photos`,
      `POST ${GRAPH}/1001/photos`,
      `POST ${GRAPH}/1001/photos`,
      `POST ${GRAPH}/1001/feed`,
      `GET ${GRAPH}/1001_3003`,
    ]);
    expect(form(requests[1]!)).toEqual({ url: "https://cdn.example.test/b.jpg", published: "false", alt_text_custom: "Alt b", access_token: TOKEN });
    for (const upload of requests.slice(0, 3)) {
      expect(upload.headers["content-type"]).toBe(FORM);
      expect(form(upload)).not.toHaveProperty("caption");
    }
    expect(requests[3]?.headers["content-type"]).toBe(FORM);
    expect(form(requests[3]!)).toEqual({
      message: "Spring sale\n#sale #spring\nhttps://shop.example.test",
      "attached_media[0]": '{"media_fbid":"p1"}',
      "attached_media[1]": '{"media_fbid":"p2"}',
      "attached_media[2]": '{"media_fbid":"p3"}',
      access_token: TOKEN,
    });

    expect(checkpoints).toEqual([
      { photoIds: ["p1"] },
      { photoIds: ["p1", "p2"] },
      { photoIds: ["p1", "p2", "p3"] },
      { photoIds: ["p1", "p2", "p3"], finalSent: true },
      { photoIds: ["p1", "p2", "p3"], finalSent: true, postId: "1001_3003" },
    ]);
    // finalSent is saved once, right before the feed post, and never before.
    expect(checkpointBefore(events, `${GRAPH}/1001/feed`)).toEqual({ photoIds: ["p1", "p2", "p3"], finalSent: true });
    const feedAt = events.findIndex((event) => event.kind === "request" && event.url === `${GRAPH}/1001/feed`);
    const earlyFinal = events.slice(0, feedAt - 1).filter((event) => event.kind === "checkpoint" && event.state.finalSent);
    expect(earlyFinal).toEqual([]);
    expect(requests.filter((request) => request.url.endsWith("/feed"))).toHaveLength(1);
  });

  it("resumes after the photos an earlier attempt uploaded", async () => {
    const { context, requests, checkpoints } = setup([{ body: { id: "p3" } }, { body: { id: "1001_3003" } }, permalinkReply("3003")]);
    const state = { photoIds: ["p1", "p2"] };
    const result = await facebookAdapter.publish(account, input([image("a"), image("b"), image("c")]), state, context);

    expect(result).toMatchObject({ status: "published", externalId: "1001_3003" });
    expect(requests).toHaveLength(3);
    expect(form(requests[0]!).url).toBe("https://cdn.example.test/c.jpg");
    expect(form(requests[1]!)["attached_media[0]"]).toBe('{"media_fbid":"p1"}');
    expect(form(requests[1]!)["attached_media[2]"]).toBe('{"media_fbid":"p3"}');
    expect(checkpoints[0]).toEqual({ photoIds: ["p1", "p2", "p3"] });
  });

  it("goes straight to the feed post when every photo is already uploaded", async () => {
    const { context, requests, checkpoints } = setup([{ body: { id: "1001_3003" } }, permalinkReply("3003")]);
    await facebookAdapter.publish(account, input([image("a"), image("b")]), { photoIds: ["p1", "p2"] }, context);
    expect(requests.map((request) => path(request))).toEqual([`${GRAPH}/1001/feed`, `${GRAPH}/1001_3003`]);
    expect(checkpoints[0]).toEqual({ photoIds: ["p1", "p2"], finalSent: true });
  });

  it("keeps the uploaded photos when a later upload fails, and never sends the feed post", async () => {
    const { context, requests, checkpoints } = setup([{ body: { id: "p1" } }, { status: 500, body: { error: { code: 2, message: "Service down" } } }]);
    const result = await facebookAdapter.publish(account, input([image("a"), image("b"), image("c")]), {}, context);
    expect(result).toEqual({ status: "failed", retryable: true, error: "Facebook had a temporary problem.", code: "unavailable" });
    expect(requests).toHaveLength(2);
    expect(checkpoints).toEqual([{ photoIds: ["p1"] }]);
  });
});

describe("facebook publish: resuming after the final request", () => {
  it("only reads the permalink when the post id is already saved", async () => {
    const { context, requests, checkpoints } = setup([permalinkReply("2002")]);
    const result = await facebookAdapter.publish(account, input([image("a")]), { finalSent: true, postId: "1001_2002" }, context);
    expect(result).toEqual({ status: "published", externalId: "1001_2002", permalink: "https://www.facebook.com/test/posts/2002" });
    expect(requests).toHaveLength(1);
    expect(checkpoints).toEqual([]);
  });

  it("sends nothing when the final request may have gone out without a known post id", async () => {
    const { context, requests, checkpoints } = setup([]);
    const result = await facebookAdapter.publish(account, input([image("a"), image("b")]), { photoIds: ["p1", "p2"], finalSent: true }, context);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "needs_attention" });
    expect(requests).toEqual([]);
    expect(checkpoints).toEqual([]);
  });

  it("still reports the post as published when the permalink cannot be read", async () => {
    for (const reply of ["network", { status: 500, body: { error: { code: 1 } } }, { body: { id: "x" } }] as Scripted[]) {
      const { context } = setup([{ body: { id: "photo-1", post_id: "1001_2002" } }, reply]);
      const result = await facebookAdapter.publish(account, input([image("a")]), {}, context);
      expect(result).toEqual({ status: "published", externalId: "1001_2002", permalink: "https://www.facebook.com/1001_2002" });
    }
  });

  it("still reports the post as published when saving its id fails", async () => {
    const { context } = setup([{ body: { id: "photo-1", post_id: "1001_2002" } }, permalinkReply("2002")]);
    let calls = 0;
    const flaky: PublishContext = {
      ...context,
      checkpoint: async () => {
        calls += 1;
        if (calls === 2) throw new Error("database down");
      },
    };
    const result = await facebookAdapter.publish(account, input([image("a")]), {}, flaky);
    expect(result).toMatchObject({ status: "published", externalId: "1001_2002" });
  });

  it("keeps finalSent when a successful reply carries no post id, since the post may be live", async () => {
    const { context, checkpoints } = setup([{ body: { ok: true } }]);
    const result = await facebookAdapter.publish(account, input([image("a")]), {}, context);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "unexpected_response" });
    expect(checkpoints).toEqual([{ finalSent: true }]);
  });
});

describe("facebook publish: errors", () => {
  const graphError = (status: number, code?: number, extra: Record<string, unknown> = {}): Scripted => ({
    status,
    body: code === undefined ? { error: { message: "Oops", ...extra } } : { error: { message: `(#${code}) access_token=${TOKEN}`, type: "OAuthException", code, ...extra } },
  });

  it.each([
    ["HTTP 429 without a code", graphError(429), true, "rate_limited"],
    ["app throttling (4)", graphError(400, 4), true, "rate_limited"],
    ["user throttling (17)", graphError(400, 17), true, "rate_limited"],
    ["Pages throttling (32)", graphError(400, 32), true, "rate_limited"],
    ["business use case limit (80001)", graphError(400, 80001), true, "rate_limited"],
    ["unknown error (1)", graphError(500, 1), true, "unavailable"],
    ["service down (2)", graphError(503, 2), true, "unavailable"],
    ["application limit (341)", graphError(400, 341), true, "unavailable"],
    ["a transient hint", graphError(400, 9999, { is_transient: true }), true, "unavailable"],
    ["HTTP 502 with no JSON", { status: 502 } as Scripted, true, "unavailable"],
    ["a network error", "network" as Scripted, true, "network"],
    ["a timeout", "timeout" as Scripted, true, "network"],
    ["an invalid token (190)", graphError(400, 190, { error_subcode: 463 }), false, "reconnect"],
    ["a session error (102)", graphError(400, 102), false, "reconnect"],
    ["a policy block (368)", graphError(400, 368), false, "policy"],
    ["a bad image (324)", graphError(400, 324), false, "invalid_media"],
    ["a duplicate (506)", graphError(400, 506), false, "duplicate"],
    ["a link that cannot be read (1609005)", graphError(400, 1609005), false, "link_failed"],
    ["a missing permission (200)", graphError(403, 200), false, "permission"],
    ["a missing Pages permission (283)", graphError(400, 283), false, "permission"],
    ["permission (10)", graphError(400, 10), false, "permission"],
    ["an invalid parameter (100)", graphError(400, 100), false, "invalid_post"],
    ["another refusal", graphError(400, 12345), false, "rejected"],
  ])("maps %s", async (_name, reply, retryable, code) => {
    const { context } = setup([reply]);
    const result = await facebookAdapter.publish(account, input([image("a")]), {}, context);
    expect(result).toMatchObject({ status: "failed", retryable, code });
    if (result.status !== "failed") throw new Error("expected a failure");
    expect(result.error).not.toContain(TOKEN);
    expect(result.error).not.toContain("graph.facebook.com");
    expect(result.error).toMatch(/^[A-Z].*\.$/);
  });

  it.each([
    ["an invalid token", graphError(400, 190)],
    ["a bare 429", graphError(429)],
  ])("clears finalSent when Facebook clearly refused the final request with %s", async (_name, reply) => {
    const { context, checkpoints } = setup([reply]);
    await facebookAdapter.publish(account, input([image("a")]), {}, context);
    expect(checkpoints).toEqual([{ finalSent: true }, { finalSent: false }]);
  });

  it("clears finalSent after a rate limit on the feed post, keeping the uploaded photos", async () => {
    const { context, checkpoints } = setup([graphError(400, 4)]);
    const result = await facebookAdapter.publish(account, input([image("a"), image("b")]), { photoIds: ["p1", "p2"] }, context);
    expect(result).toMatchObject({ status: "failed", retryable: true, code: "rate_limited" });
    expect(checkpoints).toEqual([
      { photoIds: ["p1", "p2"], finalSent: true },
      { photoIds: ["p1", "p2"], finalSent: false },
    ]);
  });

  it.each([
    ["a timeout", "timeout" as Scripted],
    ["a network error", "network" as Scripted],
    ["a 5xx", graphError(500, 2)],
    ["an unknown error (1)", graphError(400, 1)],
    ["a 4xx without a code", graphError(400)],
  ])("keeps finalSent after %s on the final request, since the post may be live", async (_name, reply) => {
    const { context, checkpoints } = setup([reply]);
    await facebookAdapter.publish(account, input([image("a")]), {}, context);
    expect(checkpoints).toEqual([{ finalSent: true }]);
  });

  it("does not post when there is no image", async () => {
    const { context, requests } = setup([]);
    const result = await facebookAdapter.publish(account, input([]), {}, context);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "no_images" });
    expect(requests).toEqual([]);
  });
});

describe("facebook tokens", () => {
  it("has no refresh step, because Page tokens do not expire", () => {
    expect(facebookAdapter.refreshToken).toBeUndefined();
  });

  it("never saves tokens while publishing", async () => {
    const { context, saved } = setup([{ body: { id: "photo-1", post_id: "1001_2002" } }, permalinkReply("2002")]);
    await facebookAdapter.publish(account, input([image("a")]), {}, context);
    expect(saved).toEqual([]);
  });
});

describe("facebook validate", () => {
  it("accepts a post that fits", () => {
    expect(facebookAdapter.validate(input([image("a")]))).toEqual([]);
  });

  it("limits the text to the channel's length", () => {
    expect(facebookAdapter.validate(input([image("a")], { text: "x".repeat(5000) }))).toEqual([]);
    const issues = facebookAdapter.validate(input([image("a")], { text: "x".repeat(5001) }));
    expect(issues).toEqual([{ code: "text_too_long", params: { length: 5001, max: 5000 }, message: "The text is 5001 characters long; Facebook posts take up to 5000." }]);
  });

  it("needs an image, and takes one while the channel has no multi-image posts", () => {
    expect(facebookAdapter.validate(input([]))).toEqual([{ code: "no_images", message: "There is no image to post." }]);
    expect(facebookAdapter.validate(input([image("a"), image("b")]))).toEqual([
      { code: "too_many_images", params: { count: 2, max: 1 }, message: "Facebook posts from this app take one image." },
    ]);
  });

  it("limits hashtags", () => {
    const issues = facebookAdapter.validate(input([image("a")], { hashtags: ["a", "b", "c", "d", "e", "f"] }));
    expect(issues).toEqual([{ code: "too_many_hashtags", params: { count: 6, max: 5 }, message: "There are 6 hashtags; Facebook posts take up to 5." }]);
  });
});

describe("facebook connection", () => {
  const exchangeInput = (fetcher: typeof fetch) => ({
    code: "AUTH-CODE",
    redirectUri: "https://app.example.test/api/connect/facebook/callback",
    clientId: "APP-ID",
    clientSecret: "APP-SECRET",
    fetch: fetcher,
  });
  const granted = { body: { data: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "public_profile"].map((permission) => ({ permission, status: "granted" })) } };

  it("is an OAuth provider without PKCE, using the Meta app's settings", () => {
    expect(facebookOAuth.provider).toBe("facebook");
    expect(facebookOAuth.pkce).toBe(false);
    expect(facebookOAuth.credentials).toEqual({ id: "META_APP_ID", secret: "META_APP_SECRET" });
    expect(facebookAdapter.connectType).toBe("oauth");
  });

  it("builds the login dialog address", () => {
    const url = new URL(facebookOAuth.authorizeUrl({ clientId: "APP-ID", redirectUri: "https://app.example.test/cb", state: "csrf-123" }));
    expect(`${url.origin}${url.pathname}`).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "APP-ID",
      redirect_uri: "https://app.example.test/cb",
      state: "csrf-123",
      response_type: "code",
      scope: "pages_show_list,pages_read_engagement,pages_manage_posts",
    });
  });

  it("sends a configuration instead of scopes for Facebook Login for Business", () => {
    const url = new URL(createFacebookOAuth({ configId: "CFG-1" }).authorizeUrl({ clientId: "APP-ID", redirectUri: "https://app.example.test/cb", state: "s" }));
    expect(url.searchParams.get("config_id")).toBe("CFG-1");
    expect(url.searchParams.has("scope")).toBe(false);
  });

  it("trades the code for a long-lived token and returns one account per Page it may post to", async () => {
    const { fetcher, requests } = fakeFetch([
      { body: { access_token: "SHORT-USER", token_type: "bearer", expires_in: 5000 } },
      { body: { access_token: "LONG-USER", token_type: "bearer", expires_in: 5183944 } },
      granted,
      { body: { id: "9001" } },
      {
        body: {
          data: [
            { id: "111", name: "Bakery", access_token: "PAGE-111", tasks: ["ANALYZE", "CREATE_CONTENT", "MANAGE"] },
            { id: "222", name: "Read only", access_token: "PAGE-222", tasks: ["ANALYZE"] },
          ],
          paging: { next: "https://graph.facebook.com/v27.0/me/accounts?after=abc&access_token=LONG-USER" },
        },
      },
      { body: { data: [{ id: "333", name: "Cafe", access_token: "PAGE-333", tasks: ["CREATE_CONTENT"] }], paging: {} } },
    ]);
    const accounts = await facebookOAuth.exchange(exchangeInput(fetcher));

    expect(requests.map((request) => request.method)).toEqual(["GET", "GET", "GET", "GET", "GET", "GET"]);
    for (const request of requests) expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(path(requests[0]!)).toBe(`${GRAPH}/oauth/access_token`);
    expect(query(requests[0]!)).toEqual({
      client_id: "APP-ID",
      redirect_uri: "https://app.example.test/api/connect/facebook/callback",
      client_secret: "APP-SECRET",
      code: "AUTH-CODE",
    });
    expect(path(requests[1]!)).toBe(`${GRAPH}/oauth/access_token`);
    expect(query(requests[1]!)).toEqual({
      grant_type: "fb_exchange_token",
      client_id: "APP-ID",
      client_secret: "APP-SECRET",
      fb_exchange_token: "SHORT-USER",
    });
    expect(path(requests[2]!)).toBe(`${GRAPH}/me/permissions`);
    expect(query(requests[2]!)).toEqual({ access_token: "LONG-USER" });
    expect(path(requests[3]!)).toBe(`${GRAPH}/me`);
    expect(query(requests[3]!)).toEqual({ fields: "id", access_token: "LONG-USER" });
    expect(path(requests[4]!)).toBe(`${GRAPH}/me/accounts`);
    expect(query(requests[4]!)).toEqual({ fields: "id,name,access_token,tasks", access_token: "LONG-USER" });
    expect(requests[5]?.url).toBe("https://graph.facebook.com/v27.0/me/accounts?after=abc&access_token=LONG-USER");

    const scopes = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "public_profile"];
    expect(accounts).toEqual([
      {
        externalId: "111",
        displayName: "Bakery",
        handle: null,
        tokens: { accessToken: "PAGE-111", refreshToken: null, expiresAt: null },
        scopes,
        meta: { pageId: "111", userId: "9001" },
      },
      {
        externalId: "333",
        displayName: "Cafe",
        handle: null,
        tokens: { accessToken: "PAGE-333", refreshToken: null, expiresAt: null },
        scopes,
        meta: { pageId: "333", userId: "9001" },
      },
    ]);
  });

  it("does not follow a paging cursor to another host", async () => {
    const { fetcher, requests } = fakeFetch([
      { body: { access_token: "SHORT-USER" } },
      { body: { access_token: "LONG-USER" } },
      granted,
      { body: { id: "9001" } },
      {
        body: {
          data: [{ id: "111", name: "Bakery", access_token: "PAGE-111", tasks: ["CREATE_CONTENT"] }],
          paging: { next: "https://evil.example.test/steal?access_token=LONG-USER" },
        },
      },
    ]);
    const accounts = await facebookOAuth.exchange(exchangeInput(fetcher));
    expect(accounts).toHaveLength(1);
    expect(requests).toHaveLength(5);
  });

  it("refuses when no Page can be posted to", async () => {
    const { fetcher } = fakeFetch([
      { body: { access_token: "SHORT-USER" } },
      { body: { access_token: "LONG-USER" } },
      granted,
      { body: { id: "9001" } },
      { body: { data: [{ id: "222", name: "Read only", access_token: "PAGE-222", tasks: ["ANALYZE"] }] } },
    ]);
    const error = await facebookOAuth.exchange(exchangeInput(fetcher)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConnectError);
    expect(error).toMatchObject({ code: "no_pages" });
  });

  it("refuses when posting was not allowed", async () => {
    const { fetcher, requests } = fakeFetch([
      { body: { access_token: "SHORT-USER" } },
      { body: { access_token: "LONG-USER" } },
      { body: { data: [{ permission: "pages_show_list", status: "granted" }, { permission: "pages_manage_posts", status: "declined" }] } },
    ]);
    const error = await facebookOAuth.exchange(exchangeInput(fetcher)).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "ConnectError", code: "denied" });
    expect(requests).toHaveLength(3);
  });

  it.each([
    ["a network error", "network" as Scripted, "network"],
    ["Facebook being down", { status: 503, body: { error: { code: 2 } } } as Scripted, "network"],
    ["a rejected code", { status: 400, body: { error: { code: 100, message: "Invalid verification code format." } } } as Scripted, "failed"],
    ["an unexpected answer", { body: { nope: true } } as Scripted, "failed"],
  ])("explains %s without leaking the code or secret", async (_name, reply, code) => {
    const { fetcher } = fakeFetch([reply]);
    const error = await facebookOAuth.exchange(exchangeInput(fetcher)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConnectError);
    expect(error).toMatchObject({ code });
    const message = (error as ConnectError).message;
    expect(message).not.toContain("APP-SECRET");
    expect(message).not.toContain("AUTH-CODE");
    expect(message).not.toContain("graph.facebook.com");
  });
});
