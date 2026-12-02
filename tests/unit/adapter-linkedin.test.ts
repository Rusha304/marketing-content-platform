import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountTokens, ProviderState, PublishContext, PublishImage, PublishInput, SocialAccount } from "@/lib/channels/adapter";
import { ReconnectError } from "@/lib/channels/adapter";
import { linkedinAdapter, linkedinOAuth, littleText } from "@/lib/channels/adapters/linkedin";
import { ConnectError } from "@/lib/channels/connect";
import { composeText } from "@/lib/channels/limits";

// Token renewal reads the app's id and secret; nothing else here needs the environment.
vi.mock("@/lib/env", () => ({ env: () => ({ LINKEDIN_CLIENT_ID: "client-id", LINKEDIN_CLIENT_SECRET: "client-secret" }) }));

const NOW = new Date("2026-12-02T10:00:00Z");
const TOKEN = "secret-access-token";
const REST_HEADERS = {
  authorization: `Bearer ${TOKEN}`,
  "linkedin-version": "202611",
  "x-restli-protocol-version": "2.0.0",
  "content-type": "application/json",
};

interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  raw: unknown;
  signal: AbortSignal | null | undefined;
}

type Reply = Response | Error;

/** A fetch that records every request and answers from a script, in order. */
function fakeFetch(replies: Reply[], events: string[] = []) {
  const requests: Recorded[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = init?.body;
    let body: unknown = raw;
    if (typeof raw === "string") body = JSON.parse(raw);
    else if (raw instanceof URLSearchParams) body = Object.fromEntries(raw);
    const method = init?.method ?? "GET";
    requests.push({ method, url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()), body, raw, signal: init?.signal });
    events.push(`${method} ${String(input)}`);
    const reply = replies.shift();
    if (!reply) throw new Error(`Unexpected request: ${method} ${String(input)}`);
    if (reply instanceof Error) throw reply;
    return reply;
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const initialized = (n: number) =>
  json(200, { value: { uploadUrlExpiresAt: 1764672000000, uploadUrl: `https://www.linkedin.com/dms-uploads/up${n}`, image: `urn:li:image:IMG${n}` } });
const uploaded = () => new Response(null, { status: 201 });
const created = (urn = "urn:li:share:7001") => new Response(null, { status: 201, headers: { "x-restli-id": urn } });

function account(overrides: Partial<SocialAccount> = {}, tokens: Partial<AccountTokens> = {}): SocialAccount {
  return {
    id: "account-1",
    provider: "linkedin",
    externalId: "abc123",
    displayName: "Min Kim",
    handle: null,
    meta: { authorUrn: "urn:li:person:abc123" },
    tokens: { accessToken: TOKEN, refreshToken: null, expiresAt: new Date(NOW.getTime() + 30 * 86_400_000), refreshExpiresAt: null, ...tokens },
    ...overrides,
  };
}

function image(n: number) {
  return {
    url: `https://cdn.test/${n}.jpg`,
    bytes: vi.fn(async () => new Uint8Array([n, 1, 2])),
    mime: "image/jpeg" as const,
    width: 1080,
    height: 1080,
    alt: `Slide ${n}`,
  } satisfies PublishImage;
}

function input(images: number, parts: Partial<Pick<PublishInput, "caption" | "hashtags" | "link">> = {}): PublishInput {
  const caption = parts.caption ?? "Spring sale";
  const hashtags = parts.hashtags ?? ["sale"];
  const link = parts.link === undefined ? "https://shop.test/spring" : parts.link;
  return {
    channel: "linkedin",
    language: "en",
    text: composeText({ caption, hashtags, link }),
    caption,
    hashtags,
    link,
    images: Array.from({ length: images }, (_, i) => image(i + 1)),
    aiGenerated: false,
  };
}

function context(replies: Reply[]) {
  const events: string[] = [];
  const { fetch, requests } = fakeFetch(replies, events);
  const checkpoints: ProviderState[] = [];
  const saved: AccountTokens[] = [];
  const ctx: PublishContext = {
    fetch,
    checkpoint: async (state) => {
      checkpoints.push(structuredClone(state));
      events.push(state.finalSent ? "checkpoint final" : "checkpoint");
    },
    saveTokens: async (tokens) => {
      saved.push(tokens);
    },
  };
  return { ctx, requests, checkpoints, saved, events };
}

const postBody = (content: unknown, commentary = "Spring sale\n#sale\nhttps://shop.test/spring") => ({
  author: "urn:li:person:abc123",
  commentary,
  visibility: "PUBLIC",
  distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
  content,
  lifecycleState: "PUBLISHED",
  isReshareDisabledByAuthor: false,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("publishing to LinkedIn", () => {
  it("uploads one image, then creates the post with it", async () => {
    const { ctx, requests, checkpoints, saved, events } = context([initialized(1), uploaded(), created()]);
    const result = await linkedinAdapter.publish(account(), input(1), {}, ctx);

    expect(result).toEqual({ status: "published", externalId: "urn:li:share:7001", permalink: "https://www.linkedin.com/feed/update/urn:li:share:7001/" });
    expect(requests.map(({ method, url, headers, body }) => ({ method, url, headers, body }))).toEqual([
      {
        method: "POST",
        url: "https://api.linkedin.com/rest/images?action=initializeUpload",
        headers: REST_HEADERS,
        body: { initializeUploadRequest: { owner: "urn:li:person:abc123" } },
      },
      {
        method: "PUT",
        url: "https://www.linkedin.com/dms-uploads/up1",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "image/jpeg" },
        body: new Uint8Array([1, 1, 2]),
      },
      {
        method: "POST",
        url: "https://api.linkedin.com/rest/posts",
        headers: REST_HEADERS,
        body: postBody({ media: { id: "urn:li:image:IMG1", altText: "Slide 1" } }),
      },
    ]);
    for (const request of requests) expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(checkpoints).toEqual([
      { images: ["urn:li:image:IMG1"] },
      { images: ["urn:li:image:IMG1"], finalSent: true },
      // The post's URN is kept, so a run that stops before recording it can still prove it went out.
      { images: ["urn:li:image:IMG1"], finalSent: true, postUrn: "urn:li:share:7001" },
    ]);
    // finalSent is saved right before the create request, and only then.
    expect(events).toEqual([
      "POST https://api.linkedin.com/rest/images?action=initializeUpload",
      "PUT https://www.linkedin.com/dms-uploads/up1",
      "checkpoint",
      "checkpoint final",
      "POST https://api.linkedin.com/rest/posts",
      "checkpoint final",
    ]);
    expect(saved).toEqual([]);
  });

  it("uploads every slide and posts them as one multi-image post", async () => {
    const { ctx, requests, checkpoints } = context([initialized(1), uploaded(), initialized(2), uploaded(), initialized(3), uploaded(), created("urn:li:ugcPost:9")]);
    const result = await linkedinAdapter.publish(account(), input(3), {}, ctx);

    expect(result).toEqual({ status: "published", externalId: "urn:li:ugcPost:9", permalink: "https://www.linkedin.com/feed/update/urn:li:ugcPost:9/" });
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      "POST https://api.linkedin.com/rest/images?action=initializeUpload",
      "PUT https://www.linkedin.com/dms-uploads/up1",
      "POST https://api.linkedin.com/rest/images?action=initializeUpload",
      "PUT https://www.linkedin.com/dms-uploads/up2",
      "POST https://api.linkedin.com/rest/images?action=initializeUpload",
      "PUT https://www.linkedin.com/dms-uploads/up3",
      "POST https://api.linkedin.com/rest/posts",
    ]);
    expect(requests[6]?.body).toEqual(
      postBody({
        multiImage: {
          images: [
            { id: "urn:li:image:IMG1", altText: "Slide 1" },
            { id: "urn:li:image:IMG2", altText: "Slide 2" },
            { id: "urn:li:image:IMG3", altText: "Slide 3" },
          ],
        },
      }),
    );
    expect(checkpoints.map((state) => state.images)).toEqual([
      ["urn:li:image:IMG1"],
      ["urn:li:image:IMG1", "urn:li:image:IMG2"],
      ["urn:li:image:IMG1", "urn:li:image:IMG2", "urn:li:image:IMG3"],
      ["urn:li:image:IMG1", "urn:li:image:IMG2", "urn:li:image:IMG3"],
      ["urn:li:image:IMG1", "urn:li:image:IMG2", "urn:li:image:IMG3"],
    ]);
    expect(checkpoints.filter((state) => state.finalSent)).toHaveLength(2);
    expect(checkpoints.at(-1)).toMatchObject({ finalSent: true, postUrn: "urn:li:ugcPost:9" });
  });

  it("uses the author from meta, so another kind of author can be added later", async () => {
    const { ctx, requests } = context([initialized(1), uploaded(), created()]);
    await linkedinAdapter.publish(account({ meta: { authorUrn: "urn:li:organization:555" } }), input(1), {}, ctx);
    expect(requests[0]?.body).toEqual({ initializeUploadRequest: { owner: "urn:li:organization:555" } });
    expect(requests[2]?.body).toMatchObject({ author: "urn:li:organization:555" });
  });

  it("leaves out empty alt text", async () => {
    const post = input(1);
    post.images[0] = { ...image(1), alt: "  " };
    const { ctx, requests } = context([initialized(1), uploaded(), created()]);
    await linkedinAdapter.publish(account(), post, {}, ctx);
    expect(requests[2]?.body).toMatchObject({ content: { media: { id: "urn:li:image:IMG1" } } });
    expect(JSON.stringify(requests[2]?.body)).not.toContain("altText");
  });

  it("resumes after a failed upload without uploading the earlier image again", async () => {
    const post = input(2);
    const first = context([initialized(1), uploaded(), json(503, { message: "Service unavailable", status: 503 })]);
    const failed = await linkedinAdapter.publish(account(), post, {}, first.ctx);
    expect(failed).toMatchObject({ status: "failed", retryable: true, code: "server_error" });
    expect(first.checkpoints).toEqual([{ images: ["urn:li:image:IMG1"] }]);
    expect(first.requests.some((request) => request.url.endsWith("/rest/posts"))).toBe(false);

    const state = { ...first.checkpoints.at(-1), other: "kept" };
    const second = context([initialized(2), uploaded(), created()]);
    const result = await linkedinAdapter.publish(account(), post, state, second.ctx);

    expect(result).toMatchObject({ status: "published", externalId: "urn:li:share:7001" });
    expect(second.requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      "POST https://api.linkedin.com/rest/images?action=initializeUpload",
      "PUT https://www.linkedin.com/dms-uploads/up2",
      "POST https://api.linkedin.com/rest/posts",
    ]);
    expect(post.images[0]?.bytes).toHaveBeenCalledTimes(1);
    expect(second.requests[2]?.body).toMatchObject({
      content: { multiImage: { images: [{ id: "urn:li:image:IMG1" }, { id: "urn:li:image:IMG2" }] } },
    });
    expect(second.checkpoints.at(-1)).toEqual({ images: ["urn:li:image:IMG1", "urn:li:image:IMG2"], other: "kept", finalSent: true, postUrn: "urn:li:share:7001" });
  });

  it("goes straight to the post when every image is already uploaded", async () => {
    const post = input(1);
    const { ctx, requests, events } = context([created()]);
    const result = await linkedinAdapter.publish(account(), post, { images: ["urn:li:image:OLD"] }, ctx);
    expect(result).toMatchObject({ status: "published" });
    expect(events).toEqual(["checkpoint final", "POST https://api.linkedin.com/rest/posts", "checkpoint final"]);
    expect(requests[0]?.body).toMatchObject({ content: { media: { id: "urn:li:image:OLD" } } });
    expect(post.images[0]?.bytes).not.toHaveBeenCalled();
  });

  it("never sends the post again once an earlier run sent it", async () => {
    const { ctx, requests, checkpoints } = context([]);
    const result = await linkedinAdapter.publish(account(), input(1), { images: ["urn:li:image:OLD"], finalSent: true }, ctx);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "needs_attention" });
    expect(requests).toEqual([]);
    expect(checkpoints).toEqual([]);
  });

  it("knows the post went out when an earlier run saved its URN, without asking LinkedIn", async () => {
    const { ctx, requests } = context([]);
    const result = await linkedinAdapter.publish(account(), input(1), { images: ["urn:li:image:OLD"], finalSent: true, postUrn: "urn:li:share:7009" }, ctx);
    expect(result).toEqual({ status: "published", externalId: "urn:li:share:7009", permalink: "https://www.linkedin.com/feed/update/urn:li:share:7009/" });
    expect(requests).toEqual([]);
  });

  it("escapes LinkedIn's reserved characters but keeps hashtags", async () => {
    const post = input(1, {
      caption: "Save (20%) on C# kits: *new* [stock] {limited} <today> | email sales@shop.test ~ back\\slash #Spring",
      hashtags: ["sale", "DIY"],
      link: "https://shop.test/a_b(1)#top",
    });
    const { ctx, requests } = context([initialized(1), uploaded(), created()]);
    await linkedinAdapter.publish(account(), post, {}, ctx);

    const expected = [
      String.raw`Save \(20%\) on C\# kits: \*new\* \[stock\] \{limited\} \<today\> \| email sales\@shop.test \~ back\\slash #Spring`,
      "#sale #DIY",
      String.raw`https://shop.test/a\_b\(1\)\#top`,
    ].join("\n");
    expect(requests[2]?.body).toMatchObject({ commentary: expected });
    // On the wire each escape is doubled by JSON.
    expect(requests[2]?.raw).toContain(String.raw`C\\# kits`);
  });

  it("treats a # as a hashtag only at the start of a word", () => {
    expect(littleText("#1 choice, C# and a#b")).toBe(String.raw`#1 choice, C\# and a\#b`);
    expect(littleText("line\n#tag # alone")).toBe(String.raw`line` + "\n" + String.raw`#tag \# alone`);
    expect(littleText(String.raw`\#x`)).toBe(String.raw`\\\#x`);
    expect(littleText("it's fine")).toBe("it's fine");
  });

  it.each([
    [429, "rate_limited"],
    [409, "conflict"],
    [500, "server_error"],
    [503, "server_error"],
    [504, "server_error"],
  ])("retries later after HTTP %i", async (status, code) => {
    const { ctx } = context([json(status, { message: "busy", status })]);
    const result = await linkedinAdapter.publish(account(), input(1), {}, ctx);
    expect(result).toMatchObject({ status: "failed", retryable: true, code });
  });

  it("retries later after a network error or a timeout", async () => {
    const network = context([new TypeError("fetch failed")]);
    expect(await linkedinAdapter.publish(account(), input(1), {}, network.ctx)).toEqual({
      status: "failed",
      retryable: true,
      error: "Could not reach LinkedIn.",
      code: "network",
    });
    const slow = context([initialized(1), new DOMException("The operation timed out.", "TimeoutError")]);
    expect(await linkedinAdapter.publish(account(), input(1), {}, slow.ctx)).toMatchObject({ status: "failed", retryable: true, code: "timeout" });
  });

  it.each([
    ["initialize", 401, "reconnect"],
    ["initialize", 403, "forbidden"],
    ["initialize", 426, "api_version"],
    ["upload", 413, "image_too_large"],
    ["upload", 415, "image_type"],
    ["upload", 422, "invalid_media"],
    ["upload", 401, "reconnect"],
  ] as const)("fails for good when the %s step gets HTTP %i", async (step, status, code) => {
    const replies = step === "initialize" ? [json(status, { message: "no", status })] : [initialized(1), json(status, { message: "no", status })];
    const { ctx, checkpoints } = context(replies);
    const result = await linkedinAdapter.publish(account(), input(1), {}, ctx);
    expect(result).toMatchObject({ status: "failed", retryable: false, code });
    expect(checkpoints.some((state) => state.finalSent)).toBe(false);
  });

  it("asks for a reconnect when the post request gets 401, taking back the sent mark: a clear refusal created nothing", async () => {
    const { ctx, checkpoints } = context([initialized(1), uploaded(), json(401, { message: "Invalid access token", status: 401, code: "EMPTY_ACCESS_TOKEN" })]);
    const result = await linkedinAdapter.publish(account(), input(1), {}, ctx);
    expect(result).toEqual({
      status: "failed",
      retryable: false,
      error: "LinkedIn no longer accepts this account's sign-in. Connect the account again.",
      code: "reconnect",
    });
    expect(checkpoints.some((state) => state.finalSent)).toBe(true);
    expect(checkpoints.at(-1)?.finalSent).toBe(false);
  });

  it("retries a throttled post request, and keeps the sent mark when LinkedIn answers with a server error", async () => {
    const throttled = context([initialized(1), uploaded(), json(429, { message: "Too many requests", status: 429 })]);
    expect(await linkedinAdapter.publish(account(), input(1), {}, throttled.ctx)).toMatchObject({ status: "failed", retryable: true, code: "rate_limited" });
    expect(throttled.checkpoints.at(-1)?.finalSent).toBe(false);
    const broken = context([initialized(1), uploaded(), json(500, { message: "Internal error", status: 500 })]);
    expect(await linkedinAdapter.publish(account(), input(1), {}, broken.ctx)).toMatchObject({ status: "failed", code: "server_error" });
    expect(broken.checkpoints.at(-1)?.finalSent).toBe(true);
  });

  it("maps refused posts to readable permanent errors without the token", async () => {
    const tooLong = context([json(400, { message: "Field too long", status: 400, code: "FIELD_LENGTH_TOO_LONG" })]);
    expect(await linkedinAdapter.publish(account(), input(1), { images: ["urn:li:image:A"] }, tooLong.ctx)).toMatchObject({
      status: "failed",
      retryable: false,
      code: "text_too_long",
    });

    const invalid = context([json(400, { message: `Bad value for token ${TOKEN}`, status: 400, code: "INVALID_VALUE_FOR_FIELD" })]);
    const result = await linkedinAdapter.publish(account(), input(1), { images: ["urn:li:image:A"] }, invalid.ctx);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "invalid_post" });
    expect(result.status === "failed" && result.error).toContain("LinkedIn refused the request as invalid.");
    expect(JSON.stringify(result)).not.toContain(TOKEN);

    const refused = context([json(422, { message: "Unprocessable", status: 422 })]);
    expect(await linkedinAdapter.publish(account(), input(1), { images: ["urn:li:image:A"] }, refused.ctx)).toMatchObject({ retryable: false, code: "rejected" });
  });

  it("counts a duplicate refusal as the post already live", async () => {
    const { ctx } = context([json(422, { message: "Content is a duplicate of urn:li:share:123456", status: 422 })]);
    expect(await linkedinAdapter.publish(account(), input(1), { images: ["urn:li:image:A"] }, ctx)).toEqual({
      status: "published",
      externalId: "urn:li:share:123456",
      permalink: "https://www.linkedin.com/feed/update/urn:li:share:123456/",
    });
  });

  it("does not claim success when the post id is missing", async () => {
    const { ctx } = context([new Response(null, { status: 201 })]);
    expect(await linkedinAdapter.publish(account(), input(1), { images: ["urn:li:image:A"] }, ctx)).toMatchObject({
      status: "failed",
      retryable: false,
      code: "no_post_id",
    });
  });

  it("does not send the token to an upload address outside LinkedIn", async () => {
    const evil = json(200, { value: { uploadUrl: "https://uploads.evil.test/x", image: "urn:li:image:X" } });
    const { ctx, requests } = context([evil]);
    expect(await linkedinAdapter.publish(account(), input(1), {}, ctx)).toMatchObject({ status: "failed", retryable: false, code: "bad_response" });
    expect(requests).toHaveLength(1);
  });

  it("retries later when an image cannot be read", async () => {
    const post = input(1);
    post.images[0] = { ...image(1), bytes: async () => Promise.reject(new Error("storage down")) };
    const { ctx } = context([initialized(1)]);
    expect(await linkedinAdapter.publish(account(), post, {}, ctx)).toMatchObject({ status: "failed", retryable: true, code: "image_read" });
  });

  it("asks for a reconnect without calling LinkedIn when the token has expired", async () => {
    const { ctx, requests } = context([]);
    const result = await linkedinAdapter.publish(account({}, { expiresAt: new Date(NOW.getTime() - 1000) }), input(1), {}, ctx);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "reconnect" });
    expect(requests).toEqual([]);
  });
});

describe("validating a LinkedIn post", () => {
  it("accepts a post that fits, up to 3,000 characters", () => {
    expect(linkedinAdapter.validate(input(1))).toEqual([]);
    expect(linkedinAdapter.validate(input(20, { caption: "x".repeat(3000), hashtags: [], link: null }))).toEqual([]);
  });

  it("reports text, image and hashtag problems in readable words", () => {
    expect(linkedinAdapter.validate(input(1, { caption: "x".repeat(3001), hashtags: [], link: null }))).toEqual([
      { code: "text_too_long", params: { length: 3001, max: 3000 }, message: "The text is 3,001 characters; LinkedIn allows 3,000." },
    ]);
    expect(linkedinAdapter.validate(input(0))).toEqual([{ code: "no_images", message: "There is no image to post." }]);
    expect(linkedinAdapter.validate(input(21))).toEqual([
      { code: "too_many_images", params: { count: 21, max: 20 }, message: "LinkedIn takes at most 20 images in one post; this one has 21." },
    ]);
    expect(linkedinAdapter.validate(input(1, { hashtags: ["a", "b", "c", "d", "e", "f"] }))).toEqual([
      { code: "too_many_hashtags", params: { count: 6, max: 5 }, message: "Use at most 5 hashtags on LinkedIn; this post has 6." },
    ]);
  });

  it("refuses an image over LinkedIn's pixel limit", () => {
    const post = input(1);
    post.images[0] = { ...image(1), width: 7000, height: 7000 };
    expect(linkedinAdapter.validate(post)).toEqual([{ code: "image_too_many_pixels", message: "An image has too many pixels for LinkedIn." }]);
  });
});

describe("renewing LinkedIn tokens", () => {
  it("asks for a reconnect when there is no refresh token, as for every self-serve app", async () => {
    const { fetch, requests } = fakeFetch([]);
    const error = await linkedinAdapter.refreshToken?.(account(), { fetch }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ReconnectError);
    expect((error as Error).message).toBe("LinkedIn tokens last 60 days; connect the account again.");
    expect(requests).toEqual([]);
  });

  it("asks for a reconnect when the refresh token itself has run out", async () => {
    const { fetch, requests } = fakeFetch([]);
    const expired = account({}, { refreshToken: "refresh-1", refreshExpiresAt: new Date(NOW.getTime() - 1) });
    await expect(linkedinAdapter.refreshToken?.(expired, { fetch })).rejects.toBeInstanceOf(ReconnectError);
    expect(requests).toEqual([]);
  });

  it("renews with a partner refresh token and keeps it, since they do not rotate", async () => {
    const refreshExpiresAt = new Date(NOW.getTime() + 200 * 86_400_000);
    const { fetch, requests } = fakeFetch([json(200, { access_token: "new-access", expires_in: 5_184_000 })]);
    const tokens = await linkedinAdapter.refreshToken?.(account({}, { refreshToken: "refresh-1", refreshExpiresAt }), { fetch });

    expect(requests.map(({ method, url, headers, body }) => ({ method, url, headers, body }))).toEqual([
      {
        method: "POST",
        url: "https://www.linkedin.com/oauth/v2/accessToken",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: { grant_type: "refresh_token", refresh_token: "refresh-1", client_id: "client-id", client_secret: "client-secret" },
      },
    ]);
    expect(requests[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(tokens).toEqual({
      accessToken: "new-access",
      refreshToken: "refresh-1",
      expiresAt: new Date(NOW.getTime() + 5_184_000_000),
      refreshExpiresAt,
    });
  });

  it("asks for a reconnect when LinkedIn refuses the refresh token, and retries later on its own errors", async () => {
    const tokens = { refreshToken: "refresh-1" };
    const refused = fakeFetch([json(400, { error: "invalid_request", error_description: "The provided authorization grant or refresh token is invalid, expired or revoked" })]);
    await expect(linkedinAdapter.refreshToken?.(account({}, tokens), { fetch: refused.fetch })).rejects.toBeInstanceOf(ReconnectError);

    const down = fakeFetch([json(503, {})]);
    const error = await linkedinAdapter.refreshToken?.(account({}, tokens), { fetch: down.fetch }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ReconnectError);
    expect(String(error)).not.toContain("refresh-1");
    expect(String(error)).not.toContain("client-secret");
  });
});

describe("connecting a LinkedIn account", () => {
  it("describes the OAuth app without PKCE", () => {
    expect(linkedinOAuth.provider).toBe("linkedin");
    expect(linkedinOAuth.pkce).toBe(false);
    expect(linkedinOAuth.credentials).toEqual({ id: "LINKEDIN_CLIENT_ID", secret: "LINKEDIN_CLIENT_SECRET" });
  });

  it("builds the authorize address with state and the minimum scopes", () => {
    const address = linkedinOAuth.authorizeUrl({ clientId: "client-id", redirectUri: "https://app.test/api/accounts/linkedin/callback", state: "s".repeat(43), codeChallenge: "ignored" });
    const url = new URL(address);
    expect(`${url.origin}${url.pathname}`).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-id",
      redirect_uri: "https://app.test/api/accounts/linkedin/callback",
      state: "s".repeat(43),
      scope: "openid profile w_member_social",
    });
    expect(address).toContain("scope=openid%20profile%20w_member_social");
    expect(address).not.toContain("code_challenge");
  });

  it("trades the code for a token, reads the member and returns the account", async () => {
    const { fetch, requests } = fakeFetch([
      json(200, { access_token: "access-1", expires_in: 5_184_000, scope: "openid,profile,w_member_social", id_token: "jwt" }),
      json(200, { sub: "abc123", name: "Min Kim", given_name: "Min", family_name: "Kim", locale: { country: "KR", language: "ko" } }),
    ]);
    const accounts = await linkedinOAuth.exchange({ code: "code-1", redirectUri: "https://app.test/cb", clientId: "client-id", clientSecret: "client-secret", fetch });

    expect(requests.map(({ method, url, headers, body }) => ({ method, url, headers, body }))).toEqual([
      {
        method: "POST",
        url: "https://www.linkedin.com/oauth/v2/accessToken",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: { grant_type: "authorization_code", code: "code-1", client_id: "client-id", client_secret: "client-secret", redirect_uri: "https://app.test/cb" },
      },
      { method: "GET", url: "https://api.linkedin.com/v2/userinfo", headers: { authorization: "Bearer access-1" }, body: undefined },
    ]);
    for (const request of requests) expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(accounts).toEqual([
      {
        externalId: "abc123",
        displayName: "Min Kim",
        handle: null,
        tokens: { accessToken: "access-1", refreshToken: null, expiresAt: new Date(NOW.getTime() + 5_184_000_000), refreshExpiresAt: null },
        scopes: ["openid", "profile", "w_member_social"],
        meta: { authorUrn: "urn:li:person:abc123" },
      },
    ]);
  });

  it("keeps a refresh token only when LinkedIn returns one", async () => {
    const { fetch } = fakeFetch([
      json(200, { access_token: "access-1", expires_in: 3600, scope: "openid profile w_member_social", refresh_token: "refresh-1", refresh_token_expires_in: 31_536_000 }),
      json(200, { sub: "abc123", given_name: "Min", family_name: "Kim" }),
    ]);
    const [connected] = await linkedinOAuth.exchange({ code: "c", redirectUri: "https://app.test/cb", clientId: "id", clientSecret: "secret", fetch });
    expect(connected?.displayName).toBe("Min Kim");
    expect(connected?.tokens).toEqual({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: new Date(NOW.getTime() + 3_600_000),
      refreshExpiresAt: new Date(NOW.getTime() + 31_536_000_000),
    });
  });

  it("explains connection failures", async () => {
    const attempt = (replies: Reply[]) =>
      linkedinOAuth.exchange({ code: "c", redirectUri: "https://app.test/cb", clientId: "id", clientSecret: "secret", fetch: fakeFetch(replies).fetch }).catch((caught: unknown) => caught);

    const refused = await attempt([json(400, { error: "invalid_request" })]);
    expect(refused).toBeInstanceOf(ConnectError);
    expect(refused).toMatchObject({ code: "failed" });
    expect(String(refused)).not.toContain("secret");
    expect(await attempt([new TypeError("fetch failed")])).toMatchObject({ code: "network" });
    expect(await attempt([json(503, {})])).toMatchObject({ code: "network" });
    expect(await attempt([json(200, { access_token: "a", expires_in: 60, scope: "openid,profile" })])).toMatchObject({ code: "denied" });
    expect(await attempt([json(200, { access_token: "a", expires_in: 60 }), json(401, { message: "no" })])).toMatchObject({ code: "failed" });
  });
});
