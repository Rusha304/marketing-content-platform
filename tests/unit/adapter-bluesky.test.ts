import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountTokens, ProviderState, PublishContext, PublishImage, PublishInput, PublishResult, SocialAccount } from "@/lib/channels/adapter";
import { ReconnectError } from "@/lib/channels/adapter";
import { blueskyAdapter, connectBluesky, facetsFor, newTid } from "@/lib/channels/adapters/bluesky";
import { ConnectError } from "@/lib/channels/connect";
import { composeText } from "@/lib/channels/limits";

const NOW = new Date("2026-12-02T10:00:00Z");
const DID = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const HANDLE = "shop.bsky.social";
const PDS = "https://morel.us-east.host.bsky.network";
const ENTRYWAY = "https://bsky.social";
const APP_PASSWORD = "abcd-efgh-ijkl-mnop";

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: "ES256K", typ: "at+jwt" })}.${b64(claims)}.signature`;
const expIn = (seconds: number) => Math.floor(NOW.getTime() / 1000) + seconds;
const ACCESS = jwt({ scope: "com.atproto.appPass", sub: DID, exp: expIn(7200) });
const ACCESS_2 = jwt({ scope: "com.atproto.appPass", sub: DID, exp: expIn(7200), n: 2 });
const REFRESH = "refresh-jwt-1";
const REFRESH_2 = "refresh-jwt-2";

interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  raw: unknown;
  signal: AbortSignal | null | undefined;
}

type Reply = Response | Error | ((request: Recorded) => Response);

/** A fetch that records every request and answers from a script, in order. */
function fakeFetch(replies: Reply[], events: string[] = []) {
  const requests: Recorded[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = init?.body;
    const body: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    const method = init?.method ?? "GET";
    const request = { method, url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()), body, raw, signal: init?.signal };
    requests.push(request);
    events.push(`${method} ${String(input)}`);
    const reply = replies.shift();
    if (!reply) throw new Error(`Unexpected request: ${method} ${String(input)}`);
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply(request) : reply;
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const xrpcError = (status: number, error: string, message = "") => json(status, { error, message });
const blob = (n: number) => ({ $type: "blob", ref: { $link: `bafkreiblob${n}` }, mimeType: "image/jpeg", size: 1000 + n });
const uploaded = (n: number) => json(200, { blob: blob(n) });
const recordCreated = (request: Recorded) => {
  const body = request.body as { rkey: string };
  return json(200, { uri: `at://${DID}/app.bsky.feed.post/${body.rkey}`, cid: "bafyreicid", validationStatus: "valid" });
};
const session = (access = ACCESS_2, refresh = REFRESH_2, extra: Record<string, unknown> = {}) =>
  json(200, { did: DID, handle: HANDLE, accessJwt: access, refreshJwt: refresh, active: true, ...extra });

function account(overrides: Partial<SocialAccount> = {}, tokens: Partial<AccountTokens> = {}): SocialAccount {
  return {
    id: "account-1",
    provider: "bluesky",
    externalId: DID,
    displayName: "Shop",
    handle: HANDLE,
    meta: { pds: PDS, sessionHost: ENTRYWAY },
    tokens: {
      accessToken: ACCESS,
      refreshToken: JSON.stringify({ refreshJwt: REFRESH, appPassword: APP_PASSWORD }),
      expiresAt: new Date(expIn(7200) * 1000),
      ...tokens,
    },
    ...overrides,
  };
}

function image(n: number, size = 1000): PublishImage {
  return {
    url: `https://storage.test/render-${n}.jpg`,
    bytes: async () => new Uint8Array(size).fill(n),
    mime: "image/jpeg",
    width: 1080,
    height: 1350,
    alt: `Slide ${n}`,
  };
}

function input(overrides: Partial<PublishInput> = {}): PublishInput {
  const caption = overrides.caption ?? "가을 세일 🍂 지금 시작";
  const hashtags = overrides.hashtags ?? ["가을세일"];
  const link = overrides.link === undefined ? "https://example.test/sale?x=1" : overrides.link;
  return {
    channel: "bluesky",
    language: "ko-KR",
    text: composeText({ caption, hashtags, link }),
    caption,
    hashtags,
    link,
    images: [image(1)],
    aiGenerated: false,
    ...overrides,
  };
}

function context(fetch: typeof globalThis.fetch, events: string[]) {
  const checkpoints: ProviderState[] = [];
  const saved: AccountTokens[] = [];
  const ctx: PublishContext = {
    fetch,
    checkpoint: async (state) => {
      checkpoints.push(state);
      events.push(`checkpoint finalSent=${String(state.finalSent ?? false)}`);
    },
    saveTokens: async (tokens) => {
      saved.push(tokens);
      events.push("saveTokens");
    },
  };
  return { ctx, checkpoints, saved };
}

async function run(replies: Reply[], options: { post?: PublishInput; state?: ProviderState; account?: SocialAccount } = {}) {
  const events: string[] = [];
  const { fetch, requests } = fakeFetch(replies, events);
  const { ctx, checkpoints, saved } = context(fetch, events);
  const result = await blueskyAdapter.publish(options.account ?? account(), options.post ?? input(), options.state ?? {}, ctx);
  return { result, requests, events, checkpoints, saved };
}

const UPLOAD = `${PDS}/xrpc/com.atproto.repo.uploadBlob`;
const CREATE = `${PDS}/xrpc/com.atproto.repo.createRecord`;
const REFRESH_URL = `${ENTRYWAY}/xrpc/com.atproto.server.refreshSession`;
const LOGIN_URL = `${ENTRYWAY}/xrpc/com.atproto.server.createSession`;
const TID = /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/;

/** No error a person reads may carry a token or the app password. */
function expectNoSecrets(result: PublishResult) {
  const text = JSON.stringify(result);
  for (const secret of [ACCESS, ACCESS_2, REFRESH, REFRESH_2, APP_PASSWORD]) expect(text).not.toContain(secret);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("publishing to Bluesky", () => {
  it("uploads the image, then creates the post record with facets, langs and alt text", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { result, requests } = await run([uploaded(1), recordCreated]);

    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([`POST ${UPLOAD}`, `POST ${CREATE}`]);
    expect(timeout).toHaveBeenCalledTimes(2);
    expect(timeout).toHaveBeenCalledWith(20_000);
    expect(requests.every((request) => request.signal instanceof AbortSignal)).toBe(true);

    const [upload, create] = requests;
    expect(upload?.headers).toEqual({ authorization: `Bearer ${ACCESS}`, "content-type": "image/jpeg" });
    expect(upload?.raw).toEqual(new Uint8Array(1000).fill(1));

    expect(create?.headers).toEqual({ authorization: `Bearer ${ACCESS}`, "content-type": "application/json" });
    const body = create?.body as { repo: string; collection: string; rkey: string; record: Record<string, unknown> };
    expect(body.rkey).toMatch(TID);
    // The first 11 characters carry the time; the last 2 the random clock id.
    expect(body.rkey.slice(0, 11)).toBe(newTid(NOW.getTime(), 0).slice(0, 11));
    expect(body).toEqual({
      repo: DID,
      collection: "app.bsky.feed.post",
      rkey: body.rkey,
      record: {
        $type: "app.bsky.feed.post",
        text: "가을 세일 🍂 지금 시작\n#가을세일\nhttps://example.test/sale?x=1",
        createdAt: "2026-12-02T10:00:00.000Z",
        langs: ["ko"],
        facets: [
          { index: { byteStart: 33, byteEnd: 46 }, features: [{ $type: "app.bsky.richtext.facet#tag", tag: "가을세일" }] },
          { index: { byteStart: 47, byteEnd: 76 }, features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://example.test/sale?x=1" }] },
        ],
        embed: {
          $type: "app.bsky.embed.images",
          images: [{ alt: "Slide 1", image: blob(1), aspectRatio: { width: 1080, height: 1350 } }],
        },
      },
    });
    expect(result).toEqual({
      status: "published",
      externalId: `at://${DID}/app.bsky.feed.post/${body.rkey}`,
      permalink: `https://bsky.app/profile/${HANDLE}/post/${body.rkey}`,
    });
  });

  it("uploads several images in order and checkpoints each blob before the final call", async () => {
    const post = input({ images: [image(1), image(2), image(3)] });
    const { result, requests, events, checkpoints } = await run([uploaded(1), uploaded(2), uploaded(3), recordCreated], { post });

    expect(requests.map((request) => request.url)).toEqual([UPLOAD, UPLOAD, UPLOAD, CREATE]);
    expect(requests.slice(0, 3).map((request) => (request.raw as Uint8Array)[0])).toEqual([1, 2, 3]);
    expect(checkpoints.map((state) => (state.blobs as unknown[]).length)).toEqual([1, 2, 3, 3]);
    expect(checkpoints[0]?.blobs).toEqual([{ blob: blob(1), uploadedAt: NOW.toISOString() }]);
    const record = (requests[3]?.body as { record: { embed: { images: { alt: string; image: unknown }[] } } }).record;
    expect(record.embed.images.map((entry) => [entry.alt, entry.image])).toEqual([
      ["Slide 1", blob(1)],
      ["Slide 2", blob(2)],
      ["Slide 3", blob(3)],
    ]);
    expect(events).toEqual([
      `POST ${UPLOAD}`,
      "checkpoint finalSent=false",
      `POST ${UPLOAD}`,
      "checkpoint finalSent=false",
      `POST ${UPLOAD}`,
      "checkpoint finalSent=false",
      "checkpoint finalSent=true",
      `POST ${CREATE}`,
    ]);
    expect(result.status).toBe("published");
  });

  it("marks finalSent once, right before the single createRecord, with the record key it uses", async () => {
    const { requests, events, checkpoints } = await run([uploaded(1), recordCreated]);
    const finalIndex = events.indexOf("checkpoint finalSent=true");
    expect(events[finalIndex + 1]).toBe(`POST ${CREATE}`);
    expect(events.filter((event) => event === "checkpoint finalSent=true")).toHaveLength(1);
    expect(requests.filter((request) => request.url === CREATE)).toHaveLength(1);
    const final = checkpoints.at(-1);
    expect(final).toMatchObject({ finalSent: true, blobs: [{ blob: blob(1) }] });
    expect(final?.rkey).toBe((requests[1]?.body as { rkey: string }).rkey);
  });

  it("does not mutate the state it was given", async () => {
    const state: ProviderState = { blobs: [] };
    await run([uploaded(1), recordCreated], { state });
    expect(state).toEqual({ blobs: [] });
  });
});

describe("resuming a Bluesky publish", () => {
  const fresh = new Date(NOW.getTime() - 2 * 60_000).toISOString();
  const stale = new Date(NOW.getTime() - 6 * 60_000).toISOString();

  it("reuses blobs uploaded less than five minutes ago", async () => {
    const post = input({ images: [image(1), image(2)] });
    const state = { blobs: [{ blob: blob(1), uploadedAt: fresh }, { blob: blob(2), uploadedAt: fresh }] };
    const { requests, result } = await run([recordCreated], { post, state });
    expect(requests.map((request) => request.url)).toEqual([CREATE]);
    const images = (requests[0]?.body as { record: { embed: { images: { image: unknown }[] } } }).record.embed.images;
    expect(images.map((entry) => entry.image)).toEqual([blob(1), blob(2)]);
    expect(result.status).toBe("published");
  });

  it("uploads only the images an earlier attempt did not finish", async () => {
    const post = input({ images: [image(1), image(2)] });
    const { requests } = await run([uploaded(2), recordCreated], { post, state: { blobs: [{ blob: blob(1), uploadedAt: fresh }] } });
    expect(requests.map((request) => request.url)).toEqual([UPLOAD, CREATE]);
    expect((requests[0]?.raw as Uint8Array)[0]).toBe(2);
  });

  it("uploads again when the saved blobs are older than five minutes", async () => {
    const { requests } = await run([uploaded(7), recordCreated], { state: { blobs: [{ blob: blob(1), uploadedAt: stale }] } });
    expect(requests.map((request) => request.url)).toEqual([UPLOAD, CREATE]);
    const images = (requests[1]?.body as { record: { embed: { images: { image: unknown }[] } } }).record.embed.images;
    expect(images[0]?.image).toEqual(blob(7));
  });

  it("finds a post an earlier attempt already created under the saved key and does not send it again", async () => {
    const rkey = newTid(NOW.getTime() - 600_000, 5);
    const getRecord = `${PDS}/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(DID)}&collection=app.bsky.feed.post&rkey=${rkey}`;
    const { requests, result, checkpoints } = await run([json(200, { uri: `at://${DID}/app.bsky.feed.post/${rkey}`, cid: "c", value: {} })], {
      state: { rkey, finalSent: true, blobs: [{ blob: blob(1), uploadedAt: fresh }] },
    });
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([`GET ${getRecord}`]);
    expect(checkpoints).toEqual([]);
    expect(result).toEqual({
      status: "published",
      externalId: `at://${DID}/app.bsky.feed.post/${rkey}`,
      permalink: `https://bsky.app/profile/${HANDLE}/post/${rkey}`,
    });
  });

  it("sends again with the same key when the earlier attempt did not arrive", async () => {
    const rkey = newTid(NOW.getTime() - 600_000, 5);
    const { requests, result } = await run([xrpcError(400, "RecordNotFound", "Could not locate record"), uploaded(1), recordCreated], {
      state: { rkey, finalSent: true },
    });
    expect(requests.map((request) => request.url.split("?")[0])).toEqual([`${PDS}/xrpc/com.atproto.repo.getRecord`, UPLOAD, CREATE]);
    expect((requests[2]?.body as { rkey: string }).rkey).toBe(rkey);
    expect(result).toMatchObject({ status: "published", permalink: `https://bsky.app/profile/${HANDLE}/post/${rkey}` });
  });

  it("treats 'record already exists' for the saved key as published", async () => {
    const rkey = newTid(NOW.getTime() - 600_000, 5);
    const { result } = await run(
      [xrpcError(400, "RecordNotFound"), xrpcError(400, "InvalidSwap", "Record already exists")],
      { state: { rkey, finalSent: true, blobs: [{ blob: blob(1), uploadedAt: fresh }] } },
    );
    expect(result).toEqual({
      status: "published",
      externalId: `at://${DID}/app.bsky.feed.post/${rkey}`,
      permalink: `https://bsky.app/profile/${HANDLE}/post/${rkey}`,
    });
  });

  it("waits when the earlier attempt cannot be checked", async () => {
    const rkey = newTid(NOW.getTime() - 600_000, 5);
    const { result, requests } = await run([xrpcError(503, "InternalServerError")], { state: { rkey, finalSent: true } });
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({ status: "failed", retryable: true });
  });
});

describe("Bluesky error mapping", () => {
  it.each([
    ["429", () => xrpcError(429, "RateLimitExceeded", "Rate Limit Exceeded")],
    ["503", () => xrpcError(503, "InternalServerError")],
    ["a 502 HTML page", () => new Response("<html>bad gateway</html>", { status: 502 })],
    ["a network error", () => new TypeError("fetch failed")],
    ["a timeout", () => new DOMException("The operation was aborted due to timeout", "TimeoutError")],
  ])("retries an upload that failed with %s, without sending the post", async (_, reply) => {
    const { result, requests, checkpoints } = await run([reply()]);
    expect(result).toMatchObject({ status: "failed", retryable: true });
    expect(requests.map((request) => request.url)).toEqual([UPLOAD]);
    expect(checkpoints.some((state) => state.finalSent)).toBe(false);
    expectNoSecrets(result);
  });

  it("fails for good on invalid media", async () => {
    const { result } = await run([xrpcError(400, "InvalidMimeType", "Wrong type")]);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "invalid_media" });
  });

  it("refuses an image over 2,000,000 bytes before sending anything", async () => {
    const { result, requests } = await run([], { post: input({ images: [image(1), image(2, 2_000_001)] }) });
    expect(requests).toEqual([]);
    expect(result).toEqual({ status: "failed", retryable: false, error: "Image 2 is larger than 2 MB, the most Bluesky accepts.", code: "image_too_large" });
  });

  it("allows an image of exactly 2,000,000 bytes", async () => {
    const { result } = await run([uploaded(1), recordCreated], { post: input({ images: [image(1, 2_000_000)] }) });
    expect(result.status).toBe("published");
  });

  it("leaves finalSent set when the final call gets no clear answer", async () => {
    const { result, checkpoints, requests } = await run([uploaded(1), xrpcError(502, "UpstreamFailure")]);
    expect(result).toMatchObject({ status: "failed", retryable: true });
    expect(checkpoints.at(-1)?.finalSent).toBe(true);
    expect(requests.filter((request) => request.url === CREATE)).toHaveLength(1);
  });

  it("clears finalSent after a clear refusal, keeping the record key", async () => {
    const { result, checkpoints } = await run([uploaded(1), xrpcError(400, "InvalidRequest", "Invalid app.bsky.feed.post record")]);
    expect(result).toEqual({
      status: "failed",
      retryable: false,
      error: "Bluesky refused the request while publishing the post: Invalid app.bsky.feed.post record",
      code: "rejected",
    });
    const last = checkpoints.at(-1);
    expect(last?.finalSent).toBe(false);
    expect(last?.rkey).toMatch(TID);
  });

  it("retries a rate-limited final call, which created nothing", async () => {
    const { result, checkpoints } = await run([uploaded(1), xrpcError(429, "RateLimitExceeded")]);
    expect(result).toMatchObject({ status: "failed", retryable: true });
    expect(checkpoints.at(-1)?.finalSent).toBe(false);
  });

  it("uploads again next time when the blobs were already deleted", async () => {
    const { result, checkpoints } = await run([uploaded(1), xrpcError(400, "BlobNotFound", "Could not find blob")]);
    expect(result).toMatchObject({ status: "failed", retryable: true, code: "blob_expired" });
    expect(checkpoints.at(-1)).toMatchObject({ finalSent: false, blobs: [] });
  });

  it("needs a reconnect when the account has no PDS on file", async () => {
    const { result, requests } = await run([], { account: account({ meta: {} }) });
    expect(requests).toEqual([]);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "reconnect" });
  });
});

describe("Bluesky sessions while publishing", () => {
  it("refreshes an expired session, saves the rotated pair at once, and carries on", async () => {
    const { result, requests, events, saved } = await run([
      xrpcError(400, "ExpiredToken", "Token has expired"),
      session(),
      uploaded(1),
      recordCreated,
    ]);
    expect(requests.map((request) => request.url)).toEqual([UPLOAD, REFRESH_URL, UPLOAD, CREATE]);
    expect(requests[1]?.headers).toEqual({ authorization: `Bearer ${REFRESH}` });
    expect(requests[1]?.raw).toBeUndefined();
    expect(saved).toEqual([
      { accessToken: ACCESS_2, refreshToken: JSON.stringify({ refreshJwt: REFRESH_2, appPassword: APP_PASSWORD }), expiresAt: new Date(expIn(7200) * 1000) },
    ]);
    expect(events.indexOf("saveTokens")).toBe(events.indexOf(`POST ${REFRESH_URL}`) + 1);
    expect(requests[2]?.headers.authorization).toBe(`Bearer ${ACCESS_2}`);
    expect(requests[3]?.headers.authorization).toBe(`Bearer ${ACCESS_2}`);
    expect(result.status).toBe("published");
  });

  it("logs in again with the app password when the refresh token is spent", async () => {
    const { result, requests, saved } = await run([
      xrpcError(400, "ExpiredToken"),
      xrpcError(400, "ExpiredToken"),
      session(),
      uploaded(1),
      recordCreated,
    ]);
    expect(requests.map((request) => request.url)).toEqual([UPLOAD, REFRESH_URL, LOGIN_URL, UPLOAD, CREATE]);
    expect(requests[2]?.headers).toEqual({ "content-type": "application/json" });
    expect(requests[2]?.body).toEqual({ identifier: HANDLE, password: APP_PASSWORD });
    expect(saved).toHaveLength(1);
    expect(result.status).toBe("published");
  });

  it("fails for good, asking to reconnect, when the app password no longer works", async () => {
    const { result, requests } = await run([
      xrpcError(400, "ExpiredToken"),
      xrpcError(400, "InvalidToken"),
      xrpcError(401, "AuthenticationRequired", "Invalid identifier or password"),
    ]);
    expect(requests.map((request) => request.url)).toEqual([UPLOAD, REFRESH_URL, LOGIN_URL]);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "reconnect" });
    expectNoSecrets(result);
  });

  it("retries later, without logging in, when the refresh hits an outage", async () => {
    const { result, requests, saved } = await run([xrpcError(400, "ExpiredToken"), xrpcError(503, "InternalServerError")]);
    expect(requests.map((request) => request.url)).toEqual([UPLOAD, REFRESH_URL]);
    expect(saved).toEqual([]);
    expect(result).toMatchObject({ status: "failed", retryable: true });
  });

  it("renews a session about to expire before the final call, which is never repeated", async () => {
    const soon = account({}, { accessToken: jwt({ scope: "com.atproto.appPass", exp: expIn(30) }) });
    const fresh = new Date(NOW.getTime() - 60_000).toISOString();
    const { requests, events } = await run([session(), recordCreated], { account: soon, state: { blobs: [{ blob: blob(1), uploadedAt: fresh }] } });
    expect(requests.map((request) => request.url)).toEqual([REFRESH_URL, CREATE]);
    expect(requests[1]?.headers.authorization).toBe(`Bearer ${ACCESS_2}`);
    expect(events.indexOf("saveTokens")).toBeLessThan(events.indexOf("checkpoint finalSent=true"));
  });

  it("renews and retries later when the final call is refused for an expired token", async () => {
    const { result, requests, checkpoints, saved } = await run([uploaded(1), xrpcError(400, "ExpiredToken"), session()]);
    expect(requests.map((request) => request.url)).toEqual([UPLOAD, CREATE, REFRESH_URL]);
    expect(checkpoints.at(-1)?.finalSent).toBe(false);
    expect(saved).toHaveLength(1);
    expect(result).toMatchObject({ status: "failed", retryable: true, code: "session" });
  });
});

describe("refreshing a Bluesky token", () => {
  it("returns the rotated pair, with the expiry read from the new token", async () => {
    const { fetch, requests } = fakeFetch([session()]);
    const tokens = await blueskyAdapter.refreshToken?.(account(), { fetch });
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([`POST ${REFRESH_URL}`]);
    expect(tokens).toEqual({
      accessToken: ACCESS_2,
      refreshToken: JSON.stringify({ refreshJwt: REFRESH_2, appPassword: APP_PASSWORD }),
      expiresAt: new Date(expIn(7200) * 1000),
    });
  });

  it("logs in with the app password when the refresh token is refused", async () => {
    const { fetch, requests } = fakeFetch([xrpcError(400, "ExpiredToken"), session()]);
    const tokens = await blueskyAdapter.refreshToken?.(account(), { fetch });
    expect(requests.map((request) => request.url)).toEqual([REFRESH_URL, LOGIN_URL]);
    expect(tokens?.accessToken).toBe(ACCESS_2);
  });

  it("asks for a reconnect when the app password no longer works", async () => {
    const { fetch } = fakeFetch([xrpcError(400, "ExpiredToken"), xrpcError(401, "AuthenticationRequired")]);
    await expect(blueskyAdapter.refreshToken?.(account(), { fetch })).rejects.toBeInstanceOf(ReconnectError);
  });

  it("asks for a reconnect when a login lands on a different account", async () => {
    const other = json(200, { did: "did:plc:someoneelse", handle: HANDLE, accessJwt: ACCESS_2, refreshJwt: REFRESH_2 });
    const { fetch } = fakeFetch([xrpcError(400, "ExpiredToken"), other]);
    await expect(blueskyAdapter.refreshToken?.(account(), { fetch })).rejects.toBeInstanceOf(ReconnectError);
  });

  it("does not ask for a reconnect during an outage", async () => {
    const { fetch } = fakeFetch([new TypeError("fetch failed")]);
    const refreshing = blueskyAdapter.refreshToken?.(account(), { fetch });
    await expect(refreshing).rejects.toThrow("Bluesky could not renew the session right now.");
    await expect(refreshing).rejects.not.toBeInstanceOf(ReconnectError);
  });
});

describe("validating a Bluesky post", () => {
  it("accepts a post that fits", () => {
    expect(blueskyAdapter.validate(input())).toEqual([]);
  });

  it("counts graphemes, then bytes", () => {
    expect(blueskyAdapter.validate(input({ text: "가".repeat(301) }))).toEqual([
      { code: "text_too_long", params: { length: 301, max: 300 }, message: "The text is 301 characters; Bluesky allows 300." },
    ]);
    const family = "👩‍👩‍👧‍👦".repeat(130);
    expect(blueskyAdapter.validate(input({ text: family }))[0]).toMatchObject({ code: "text_too_many_bytes", params: { max: 3000 } });
  });

  it("needs one to four images and at most three hashtags", () => {
    expect(blueskyAdapter.validate(input({ images: [] }))).toEqual([{ code: "no_images", message: "There is no image to post." }]);
    expect(blueskyAdapter.validate(input({ images: [1, 2, 3, 4, 5].map((n) => image(n)) }))[0]).toMatchObject({ code: "too_many_images" });
    expect(blueskyAdapter.validate(input({ images: [1, 2, 3, 4].map((n) => image(n)) }))).toEqual([]);
    expect(blueskyAdapter.validate(input({ hashtags: ["a", "b", "c", "d"] }))[0]).toMatchObject({ code: "too_many_hashtags" });
  });
});

describe("Bluesky rich text", () => {
  const decode = (text: string, start: number, end: number) => new TextDecoder().decode(new TextEncoder().encode(text).slice(start, end));

  it("uses UTF-8 byte offsets for Korean and emoji text", () => {
    const text = "🍂🍂 가을 #세일 https://shop.test/가을";
    const facets = facetsFor(text, null);
    expect(facets.map((facet) => decode(text, facet.index.byteStart, facet.index.byteEnd))).toEqual(["#세일", "https://shop.test/가을"]);
    // 🍂🍂 (8) + space + 가을 (6) + space = 16; #세일 is 7 bytes.
    expect(facets[0]?.index).toEqual({ byteStart: 16, byteEnd: 23 });
  });

  it("keeps a # inside a link out of the tags, and strips trailing punctuation", () => {
    const text = "See https://shop.test/a#top. #Sale, #2026 and #가을🍂!";
    const facets = facetsFor(text, null);
    expect(facets.map((facet) => [decode(text, facet.index.byteStart, facet.index.byteEnd), facet.features[0]])).toEqual([
      ["https://shop.test/a#top", { $type: "app.bsky.richtext.facet#link", uri: "https://shop.test/a#top" }],
      ["#Sale", { $type: "app.bsky.richtext.facet#tag", tag: "Sale" }],
      ["#가을🍂", { $type: "app.bsky.richtext.facet#tag", tag: "가을🍂" }],
    ]);
  });

  it("makes a bare-domain link clickable", () => {
    expect(facetsFor("Visit shop.test today", "shop.test")).toEqual([
      { index: { byteStart: 6, byteEnd: 15 }, features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://shop.test" }] },
    ]);
  });

  it("makes record keys in the TID format that sort by time", () => {
    const early = newTid(NOW.getTime(), 1023);
    const late = newTid(NOW.getTime() + 1, 0);
    expect(early).toMatch(TID);
    expect(late > early).toBe(true);
  });
});

describe("connecting a Bluesky account", () => {
  const resolveUrl = `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${HANDLE}`;
  const plcUrl = `https://plc.directory/${DID}`;
  const profileUrl = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(DID)}`;
  const didDoc = (endpoint: string) =>
    json(200, {
      id: DID,
      alsoKnownAs: [`at://${HANDLE}`],
      service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: endpoint }],
    });
  const connect = (fetch: typeof globalThis.fetch, identifier = "@Shop.bsky.social", appPassword = APP_PASSWORD) =>
    connectBluesky({ identifier, appPassword, fetch });

  it("resolves the handle, logs in on the entryway for a Bluesky-hosted PDS, and reads the display name", async () => {
    const { fetch, requests } = fakeFetch([
      json(200, { did: DID }),
      didDoc(PDS),
      session(ACCESS, REFRESH),
      json(200, { did: DID, handle: HANDLE, displayName: " Corner Shop " }),
    ]);
    const connected = await connect(fetch);
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      `GET ${resolveUrl}`,
      `GET ${plcUrl}`,
      `POST ${LOGIN_URL}`,
      `GET ${profileUrl}`,
    ]);
    expect(requests[2]?.headers).toEqual({ "content-type": "application/json" });
    expect(requests[2]?.body).toEqual({ identifier: HANDLE, password: APP_PASSWORD });
    expect(requests[3]?.headers).toEqual({});
    expect(connected).toEqual({
      externalId: DID,
      displayName: "Corner Shop",
      handle: HANDLE,
      tokens: { accessToken: ACCESS, refreshToken: JSON.stringify({ refreshJwt: REFRESH, appPassword: APP_PASSWORD }), expiresAt: new Date(expIn(7200) * 1000) },
      scopes: [],
      meta: { pds: PDS, sessionHost: ENTRYWAY },
    });
  });

  it("follows no redirect: a host named in a DID document could point anywhere", async () => {
    const modes: (RequestRedirect | undefined)[] = [];
    const { fetch: inner } = fakeFetch([json(200, { did: DID }), didDoc(PDS), session(ACCESS, REFRESH), json(200, { did: DID, handle: HANDLE })]);
    const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      modes.push(init?.redirect);
      return inner(input, init);
    }) as typeof globalThis.fetch;
    await connect(fetch);
    expect(modes).toEqual(["error", "error", "error", "error"]);
  });

  it("logs in on a self-hosted PDS directly, and falls back to the handle for the name", async () => {
    const own = "https://pds.example.org";
    const { fetch, requests } = fakeFetch([json(200, { did: DID }), didDoc(`${own}/`), session(jwt({ scope: "com.atproto.appPass" }), REFRESH), xrpcError(500, "InternalServerError")]);
    const connected = await connect(fetch);
    expect(requests[2]?.url).toBe(`${own}/xrpc/com.atproto.server.createSession`);
    expect(connected).toMatchObject({ displayName: HANDLE, meta: { pds: own, sessionHost: own }, tokens: { expiresAt: null } });
  });

  it("refuses a wrong password", async () => {
    const { fetch } = fakeFetch([json(200, { did: DID }), didDoc(PDS), xrpcError(401, "AuthenticationRequired", "Invalid identifier or password")]);
    const error = await connect(fetch).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConnectError);
    expect(error).toMatchObject({ code: "invalid_credentials" });
    expect(String((error as Error).message)).not.toContain(APP_PASSWORD);
  });

  it("asks for an app password when the main password needs a 2FA code", async () => {
    const { fetch } = fakeFetch([json(200, { did: DID }), didDoc(PDS), xrpcError(401, "AuthFactorTokenRequired", "A sign in code has been sent")]);
    await expect(connect(fetch)).rejects.toMatchObject({ code: "invalid_credentials", message: expect.stringContaining("app password") });
  });

  it("refuses the main password even without 2FA", async () => {
    const { fetch } = fakeFetch([json(200, { did: DID }), didDoc(PDS), session(jwt({ scope: "com.atproto.access", exp: expIn(7200) }), REFRESH)]);
    await expect(connect(fetch)).rejects.toMatchObject({ code: "invalid_credentials", message: expect.stringContaining("app password") });
  });

  it("says when no account has the handle", async () => {
    const { fetch, requests } = fakeFetch([xrpcError(400, "InvalidRequest", "Unable to resolve handle")]);
    await expect(connect(fetch)).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(requests).toHaveLength(1);
  });

  it("refuses an email or malformed handle before any request", async () => {
    const { fetch, requests } = fakeFetch([]);
    await expect(connect(fetch, "me@example.com")).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(requests).toEqual([]);
  });

  it("reports an outage as a network problem", async () => {
    const { fetch } = fakeFetch([xrpcError(503, "InternalServerError")]);
    await expect(connect(fetch)).rejects.toMatchObject({ code: "network" });
  });

  it.each(["http://pds.example.org", "https://10.0.0.5", "https://localhost", "https://user:pass@pds.example.org"])(
    "refuses a PDS address it should not send a password to (%s)",
    async (endpoint) => {
      const { fetch, requests } = fakeFetch([json(200, { did: DID }), didDoc(endpoint)]);
      await expect(connect(fetch)).rejects.toMatchObject({ code: "failed" });
      expect(requests).toHaveLength(2);
    },
  );

  it("refuses a login that lands on a different account than the handle", async () => {
    const other = json(200, { did: "did:plc:someoneelse", handle: HANDLE, accessJwt: ACCESS, refreshJwt: REFRESH });
    const { fetch } = fakeFetch([json(200, { did: DID }), didDoc(PDS), other]);
    await expect(connect(fetch)).rejects.toMatchObject({ code: "failed" });
  });
});
