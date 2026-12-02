import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountTokens, ProviderState, PublishContext, PublishImage, PublishInput, SocialAccount } from "@/lib/channels/adapter";
import { ReconnectError } from "@/lib/channels/adapter";
import { instagramAdapter, instagramOAuth } from "@/lib/channels/adapters/instagram";
import { ConnectError } from "@/lib/channels/connect";

const API = "https://graph.instagram.com/v27.0";
const IG = "17841400000000001";
const TOKEN = "IGAAsecretLongLivedToken123";
const NOW = new Date("2026-12-02T10:00:00Z");

interface Sent {
  kind: "fetch";
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | FormData | null;
  timed: boolean;
}
type Event = Sent | { kind: "checkpoint"; state: ProviderState };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const raw = (text: string, status = 200) => new Response(text, { status, headers: { "content-type": "application/json" } });
const graphError = (status: number, code: number, subcode?: number, type = "OAuthException") =>
  json({ error: { message: `Error ${TOKEN}`, type, code, error_subcode: subcode, fbtrace_id: "Axyz" } }, status);
const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

// The adapter turns a thrown fetch into a network failure, so a script that
// runs dry would pass for one; every test checks none did.
let starved = 0;

/** A fetch that records every request and answers from a script, in order. */
function harness(script: (Response | Error)[]) {
  const log: Event[] = [];
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body = init?.body;
    log.push({
      kind: "fetch",
      method: init?.method ?? "GET",
      url: String(input),
      headers,
      body: typeof body === "string" || body instanceof FormData ? body : null,
      timed: init?.signal instanceof AbortSignal,
    });
    const next = script.shift();
    if (!next) {
      starved += 1;
      throw new Error("No scripted answer left");
    }
    if (next instanceof Error) throw next;
    return next;
  };
  const saved: AccountTokens[] = [];
  const context: PublishContext = {
    fetch: fake,
    checkpoint: async (state) => {
      log.push({ kind: "checkpoint", state: structuredClone(state) });
    },
    saveTokens: async (tokens) => {
      saved.push(tokens);
    },
  };
  const requests = () => log.filter((event): event is Sent => event.kind === "fetch");
  const checkpoints = () => log.flatMap((event) => (event.kind === "checkpoint" ? [event.state] : []));
  /** The run in short: "GET quota", "POST media", "checkpoint", "checkpoint finalSent". */
  const steps = () =>
    log.map((event) => {
      if (event.kind === "checkpoint") return event.state.finalSent ? "checkpoint finalSent" : "checkpoint";
      const path = new URL(event.url).pathname.replace(`/v27.0/${IG}/`, "").replace("/v27.0/", "");
      return `${event.method} ${path === "content_publishing_limit" ? "quota" : path}`;
    });
  return { log, fetch: fake, context, saved, requests, checkpoints, steps, script };
}

const form = (sent: Sent | undefined) => Object.fromEntries(new URLSearchParams(typeof sent?.body === "string" ? sent.body : ""));

const account: SocialAccount = {
  id: "acc-1",
  provider: "instagram",
  externalId: IG,
  displayName: "shop",
  handle: "shop",
  meta: { igUserId: IG },
  tokens: { accessToken: TOKEN, refreshToken: null, expiresAt: new Date(NOW.getTime() + 30 * 86_400_000) },
};

const image = (n: number, extra: Partial<PublishImage> = {}): PublishImage => ({
  url: `https://cdn.example.test/renders/slide-${n}.jpg`,
  bytes: async () => {
    throw new Error("Instagram never takes bytes");
  },
  mime: "image/jpeg",
  width: 1080,
  height: 1080,
  alt: `Slide ${n}`,
  ...extra,
});

const input = (images: number, extra: Partial<PublishInput> = {}): PublishInput => ({
  channel: "instagram",
  language: "en",
  text: "Spring sale\n#sale",
  caption: "Spring sale",
  hashtags: ["sale"],
  link: null,
  images: Array.from({ length: images }, (_, index) => image(index + 1)),
  aiGenerated: false,
  ...extra,
});

const quota = (usage = 2, total = 50) => json({ data: [{ quota_usage: usage, config: { quota_total: total, quota_duration: 86400 } }] });
const created = (id: string) => json({ id });
const status = (code: string, detail = "") => json({ status_code: code, status: detail, id: "x" });
const permalink = (id: string) => json({ id, permalink: "https://www.instagram.com/p/ABC123/", shortcode: "ABC123" });

beforeEach(() => {
  starved = 0;
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  expect(starved).toBe(0);
});

describe("instagram publish: single image", () => {
  it("checks the quota, creates the container, waits for it and publishes once", async () => {
    const h = harness([quota(), created("9001"), status("FINISHED"), created("18000000000000099"), permalink("18000000000000099")]);
    const result = await instagramAdapter.publish(account, input(1, { aiGenerated: true }), {}, h.context);

    expect(result).toEqual({ status: "published", externalId: "18000000000000099", permalink: "https://www.instagram.com/p/ABC123/" });
    expect(h.steps()).toEqual(["GET quota", "POST media", "checkpoint", "GET 9001", "checkpoint finalSent", "POST media_publish", "checkpoint finalSent", "GET 18000000000000099"]);

    const [limit, create, poll, publish, read] = h.requests();
    expect(limit?.url).toBe(`${API}/${IG}/content_publishing_limit?fields=quota_usage%2Cconfig&access_token=${TOKEN}`);
    expect(limit?.method).toBe("GET");
    expect(create?.url).toBe(`${API}/${IG}/media`);
    expect(create?.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(create?.headers.authorization).toBeUndefined();
    expect(form(create)).toEqual({
      image_url: "https://cdn.example.test/renders/slide-1.jpg",
      caption: "Spring sale\n#sale",
      is_ai_generated: "true",
      access_token: TOKEN,
    });
    expect(poll?.url).toBe(`${API}/9001?fields=status_code%2Cstatus&access_token=${TOKEN}`);
    expect(publish?.url).toBe(`${API}/${IG}/media_publish`);
    expect(publish?.method).toBe("POST");
    expect(form(publish)).toEqual({ creation_id: "9001", access_token: TOKEN });
    expect(read?.url).toBe(`${API}/18000000000000099?fields=id%2Cpermalink%2Cshortcode&access_token=${TOKEN}`);
    expect(h.requests().every((sent) => sent.timed)).toBe(true);

    expect(h.checkpoints()[0]).toMatchObject({ container: "9001" });
    expect(h.checkpoints()[1]).toMatchObject({ container: "9001", finished: ["9001"], finalSent: true });
    expect(h.checkpoints()[2]).toMatchObject({ mediaId: "18000000000000099", finalSent: true });
    expect(h.saved).toEqual([]);
    expect(h.script).toHaveLength(0);
  });

  it("leaves the AI label off when the post is not marked AI-made", async () => {
    const h = harness([quota(), created("9001"), status("FINISHED"), created("777"), permalink("777")]);
    await instagramAdapter.publish(account, input(1), {}, h.context);
    expect(form(h.requests()[1])).not.toHaveProperty("is_ai_generated");
  });

  it("keeps a media id longer than a double holds", async () => {
    const h = harness([quota(), created("9001"), status("FINISHED"), raw('{"id":17841405822304914}'), permalink("17841405822304914")]);
    const result = await instagramAdapter.publish(account, input(1), {}, h.context);
    expect(result).toMatchObject({ status: "published", externalId: "17841405822304914" });
  });
});

describe("instagram publish: carousel", () => {
  it("creates one child per image, then the parent with the caption, and publishes the parent", async () => {
    const h = harness([
      quota(),
      created("101"),
      created("102"),
      created("103"),
      status("FINISHED"),
      status("FINISHED"),
      status("FINISHED"),
      created("200"),
      status("FINISHED"),
      created("555"),
      permalink("555"),
    ]);
    const result = await instagramAdapter.publish(account, input(3, { aiGenerated: true }), {}, h.context);

    expect(result).toEqual({ status: "published", externalId: "555", permalink: "https://www.instagram.com/p/ABC123/" });
    expect(h.steps()).toEqual([
      "GET quota",
      "POST media",
      "checkpoint",
      "POST media",
      "checkpoint",
      "POST media",
      "checkpoint",
      "GET 101",
      "GET 102",
      "GET 103",
      "POST media",
      "checkpoint",
      "GET 200",
      "checkpoint finalSent",
      "POST media_publish",
      "checkpoint finalSent",
      "GET 555",
    ]);
    const sent = h.requests();
    for (const [index, child] of sent.slice(1, 4).entries()) {
      // No caption and no AI label on carousel items.
      expect(form(child)).toEqual({ image_url: `https://cdn.example.test/renders/slide-${index + 1}.jpg`, is_carousel_item: "true", access_token: TOKEN });
    }
    expect(form(sent[7])).toEqual({ media_type: "CAROUSEL", children: "101,102,103", caption: "Spring sale\n#sale", is_ai_generated: "true", access_token: TOKEN });
    expect(form(sent[9])).toEqual({ creation_id: "200", access_token: TOKEN });
    // Every container id is saved the moment it exists.
    expect(h.checkpoints().slice(0, 4)).toEqual([
      expect.objectContaining({ children: ["101"], container: null }),
      expect.objectContaining({ children: ["101", "102"] }),
      expect.objectContaining({ children: ["101", "102", "103"] }),
      expect.objectContaining({ container: "200" }),
    ]);
  });

  it("waits while a child is still processing, then resumes without creating anything twice", async () => {
    const first = harness([quota(), created("101"), created("102"), status("FINISHED"), status("IN_PROGRESS")]);
    const pending = await instagramAdapter.publish(account, input(2), {}, first.context);
    expect(pending).toEqual({
      status: "pending",
      retryAfterSec: 10,
      state: expect.objectContaining({ children: ["101", "102"], container: null, finished: ["101"], polls: 1 }),
    });
    if (pending.status !== "pending") throw new Error("expected pending");
    expect(pending.state.finalSent).toBeUndefined();
    expect(first.steps()).not.toContain("POST media_publish");

    const second = harness([quota(), status("FINISHED"), created("200"), status("FINISHED"), created("555"), permalink("555")]);
    const result = await instagramAdapter.publish(account, input(2), pending.state, second.context);
    expect(result).toMatchObject({ status: "published", externalId: "555" });
    // 101 was already seen finished; only 102 is checked again.
    expect(second.steps()).toEqual(["GET quota", "GET 102", "POST media", "checkpoint", "GET 200", "checkpoint finalSent", "POST media_publish", "checkpoint finalSent", "GET 555"]);
  });

  it("creates only the children a crashed run had not created", async () => {
    const h = harness([quota(), created("103"), status("FINISHED"), status("FINISHED"), created("200"), status("FINISHED"), created("555"), permalink("555")]);
    const state = { children: ["101", "102"], container: null, finished: ["101"], recreated: false, polls: 0, mediaId: null };
    await instagramAdapter.publish(account, input(3), state, h.context);
    const media = h.requests().filter((sent) => sent.url === `${API}/${IG}/media`);
    expect(media.map(form).map((body) => body.image_url ?? body.children)).toEqual(["https://cdn.example.test/renders/slide-3.jpg", "101,102,103"]);
  });
});

describe("instagram publish: the final call", () => {
  it("resumes a single image from its saved container and marks finalSent only right before media_publish", async () => {
    const h = harness([quota(), status("FINISHED"), created("555"), permalink("555")]);
    await instagramAdapter.publish(account, input(1), { container: "9001" }, h.context);
    const index = h.log.findIndex((event) => event.kind === "fetch" && event.url.endsWith("/media_publish"));
    expect(h.log[index - 1]).toEqual({ kind: "checkpoint", state: expect.objectContaining({ finalSent: true, container: "9001" }) });
    // No finalSent before that point, and media_publish exactly once.
    expect(h.log.slice(0, index - 1).some((event) => event.kind === "checkpoint" && event.state.finalSent)).toBe(false);
    expect(h.requests().filter((sent) => sent.url.endsWith("/media_publish"))).toHaveLength(1);
    expect(h.requests().some((sent) => sent.url === `${API}/${IG}/media`)).toBe(false);
  });

  it("never sends media_publish again once a run may have sent it", async () => {
    const h = harness([]);
    const result = await instagramAdapter.publish(account, input(1), { container: "9001", finalSent: true }, h.context);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "needs_attention" });
    expect(h.requests()).toHaveLength(0);
  });

  it("leaves finalSent set when media_publish times out or fails on Instagram's side", async () => {
    for (const answer of [timeout(), graphError(500, 2)]) {
      const h = harness([quota(), status("FINISHED"), answer]);
      const result = await instagramAdapter.publish(account, input(1), { container: "9001" }, h.context);
      expect(result).toMatchObject({ status: "failed", retryable: true });
      expect(h.checkpoints().at(-1)?.finalSent).toBe(true);
    }
  });

  it("takes finalSent back when Instagram clearly refuses media_publish", async () => {
    const h = harness([quota(), status("FINISHED"), graphError(400, 9, 2207042)]);
    const result = await instagramAdapter.publish(account, input(1), { container: "9001" }, h.context);
    expect(result).toMatchObject({ status: "failed", retryable: true, code: "quota" });
    expect(h.checkpoints().map((state) => state.finalSent === true)).toEqual([true, false]);
    expect(h.checkpoints().at(-1)).toMatchObject({ container: "9001" });
  });

  it("reads the permalink twice before falling back to the profile address", async () => {
    const retried = harness([quota(), status("FINISHED"), created("555"), graphError(500, 1), permalink("555")]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001" }, retried.context)).toMatchObject({
      status: "published",
      permalink: "https://www.instagram.com/p/ABC123/",
    });

    const fallback = harness([quota(), status("FINISHED"), created("555"), graphError(500, 1), timeout()]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001" }, fallback.context)).toEqual({
      status: "published",
      externalId: "555",
      permalink: "https://www.instagram.com/shop/",
    });

    const shortcode = harness([quota(), status("FINISHED"), created("555"), json({ id: "555", shortcode: "XYZ_9" })]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001" }, shortcode.context)).toMatchObject({
      permalink: "https://www.instagram.com/p/XYZ_9/",
    });
  });
});

describe("instagram publish: waiting and failures", () => {
  it("returns pending while the container processes, and gives up the attempt after about five minutes", async () => {
    const h = harness([quota(), status("IN_PROGRESS")]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001", polls: 3 }, h.context)).toMatchObject({
      status: "pending",
      retryAfterSec: 10,
      state: { container: "9001", polls: 4 },
    });

    const late = harness([quota(), status("IN_PROGRESS")]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001", polls: 29 }, late.context)).toMatchObject({
      status: "failed",
      retryable: true,
      code: "processing",
    });
    expect(late.checkpoints().at(-1)).toMatchObject({ container: "9001", polls: 0 });
  });

  it("stops before creating anything when the publishing quota is used up", async () => {
    const h = harness([quota(50, 50)]);
    const result = await instagramAdapter.publish(account, input(1), {}, h.context);
    expect(result).toEqual({
      status: "failed",
      retryable: true,
      code: "quota",
      error: "The account has reached Instagram's limit of 50 posts in 24 hours. Publishing will be tried again later.",
      // The limit frees up over the day: an hour's wait, not the usual backoff.
      retryAfterSec: 3600,
    });
    expect(h.requests()).toHaveLength(1);
  });

  it("fails for good on a container in ERROR, and forgets it so a retry starts over", async () => {
    const h = harness([quota(), status("ERROR", "2207052")]);
    const result = await instagramAdapter.publish(account, input(1), { container: "9001" }, h.context);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "image_unreachable" });
    expect(h.checkpoints().at(-1)).toMatchObject({ container: null, children: [] });
  });

  it("prepares an expired container again once, then gives up", async () => {
    const once = harness([quota(), status("EXPIRED"), created("9002"), status("FINISHED"), created("555"), permalink("555")]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001" }, once.context)).toMatchObject({ status: "published" });
    expect(once.checkpoints()[0]).toMatchObject({ container: null, recreated: true });
    expect(once.checkpoints()[1]).toMatchObject({ container: "9002" });

    const twice = harness([quota(), status("EXPIRED")]);
    const result = await instagramAdapter.publish(account, input(1), { container: "9001", recreated: true }, twice.context);
    expect(result).toMatchObject({ status: "failed", retryable: false, code: "expired" });
    expect(twice.requests().some((sent) => sent.url.endsWith("/media_publish"))).toBe(false);
  });

  it.each([
    ["429", json({}, 429), true, "rate_limited"],
    ["a 5xx", new Response("bad gateway", { status: 502 }), true, "server_error"],
    ["a timeout", timeout(), true, "timeout"],
    ["a network error", new TypeError("fetch failed"), true, "network"],
    ["throttling code 4", graphError(400, 4), true, "rate_limited"],
    ["code 80002", graphError(400, 80002), true, "rate_limited"],
    ["an image download timeout", graphError(400, -2, 2207003), true, "image_timeout"],
    ["an expired token", graphError(400, 190, 463), false, "auth"],
    ["a 401", new Response("", { status: 401 }), false, "auth"],
    ["a missing permission", graphError(403, 10), false, "permission"],
    ["a non-JPEG image", graphError(400, 36001, 2207005), false, "image_format"],
    ["a bad aspect ratio", graphError(400, 36003, 2207009), false, "image_ratio"],
    ["an unreachable image", graphError(400, 9004, 2207052), false, "image_unreachable"],
    ["a spam flag", graphError(400, 4, 2207051), false, "spam"],
    ["a restricted account", graphError(400, 25, 2207050), false, "account_restricted"],
    ["an unknown refusal", graphError(400, 12345, undefined, "GraphMethodException"), false, "rejected"],
  ] as const)("maps %s while creating the container", async (_name, answer, retryable, code) => {
    const h = harness([quota(), answer]);
    const result = await instagramAdapter.publish(account, input(1), {}, h.context);
    expect(result).toMatchObject({ status: "failed", retryable, code });
    if (result.status !== "failed") throw new Error("expected a failure");
    expect(result.error).not.toContain(TOKEN);
    expect(result.error).not.toContain("graph.instagram.com");
    expect(result.error).toMatch(/^[A-Z].*\.$/);
    expect(h.checkpoints()).toEqual([]);
  });

  it("forgets containers after a refusal a Retry could not get past, but keeps them for a reconnect", async () => {
    const parent = harness([quota(), status("FINISHED"), status("FINISHED"), graphError(400, 100, 2207028)]);
    const state = { children: ["101", "102"], container: null, finished: [] };
    expect(await instagramAdapter.publish(account, input(2), state, parent.context)).toMatchObject({ status: "failed", retryable: false, code: "carousel_count" });
    expect(parent.checkpoints()).toEqual([expect.objectContaining({ children: [], container: null, finished: [] })]);

    const spam = harness([quota(), status("FINISHED"), graphError(400, 4, 2207051)]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001" }, spam.context)).toMatchObject({ code: "spam", retryable: false });
    expect(spam.checkpoints().at(-1)).toEqual(expect.objectContaining({ container: null }));
    expect(spam.checkpoints().at(-1)?.finalSent).toBeUndefined();

    const auth = harness([quota(), status("FINISHED"), graphError(400, 190)]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001" }, auth.context)).toMatchObject({ code: "auth" });
    expect(auth.checkpoints().at(-1)).toEqual(expect.objectContaining({ container: "9001", finished: ["9001"] }));
    expect(auth.checkpoints().at(-1)?.finalSent).toBeUndefined();

    // An unrecognised OAuthException at media_publish says too little: finalSent stays.
    const unclear = harness([quota(), status("FINISHED"), graphError(400, 31337)]);
    expect(await instagramAdapter.publish(account, input(1), { container: "9001" }, unclear.context)).toMatchObject({ code: "auth" });
    expect(unclear.checkpoints().at(-1)?.finalSent).toBe(true);
  });

  it("never renews tokens while publishing", async () => {
    const h = harness([quota(), graphError(400, 190)]);
    await instagramAdapter.publish(account, input(1), {}, h.context);
    expect(h.saved).toEqual([]);
  });
});

describe("instagram validate", () => {
  it("accepts a post that fits", () => {
    expect(instagramAdapter.validate(input(1))).toEqual([]);
    expect(instagramAdapter.validate(input(10))).toEqual([]);
  });

  it("reports text, image and hashtag problems", () => {
    const codes = (post: PublishInput) => instagramAdapter.validate(post).map((issue) => issue.code);
    expect(codes(input(1, { text: "x".repeat(2201) }))).toEqual(["text_too_long"]);
    expect(codes(input(0))).toEqual(["no_images"]);
    expect(codes(input(11))).toEqual(["too_many_images"]);
    expect(codes(input(1, { hashtags: ["a", "b", "c", "d", "e", "f"] }))).toEqual(["too_many_hashtags"]);
    // Tags typed into the caption count too, once each.
    expect(codes(input(1, { caption: "#a #b #c", hashtags: ["a", "d", "e"] }))).toEqual([]);
    expect(codes(input(1, { caption: "#a #b #c", hashtags: ["d", "e", "f"] }))).toEqual(["too_many_hashtags"]);
    expect(codes(input(1, { images: [image(1, { url: "http://127.0.0.1/renders/1.jpg" })] }))).toEqual(["image_not_public"]);
    expect(codes(input(1, { images: [image(1, { width: 1080, height: 1920 })] }))).toEqual(["image_shape"]);
    expect(instagramAdapter.validate(input(1, { text: "x".repeat(2201) }))[0]?.message).toBe("The text is 2201 characters; Instagram allows 2200.");
  });
});

describe("instagram token refresh", () => {
  it("renews the long-lived token with refresh_access_token", async () => {
    const h = harness([json({ access_token: "IGAAnewToken", token_type: "bearer", expires_in: 5_184_000 })]);
    const tokens = await instagramAdapter.refreshToken!(account, { fetch: h.fetch });
    expect(tokens).toEqual({ accessToken: "IGAAnewToken", refreshToken: null, expiresAt: new Date(NOW.getTime() + 5_184_000_000) });
    expect(h.requests()[0]?.url).toBe(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${TOKEN}`);
    expect(h.requests()[0]?.method).toBe("GET");
  });

  it("asks for a reconnect when the token is invalid or already expired", async () => {
    const invalid = harness([graphError(400, 190)]);
    const error = await instagramAdapter.refreshToken!(account, { fetch: invalid.fetch }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ReconnectError);
    expect(String(error)).not.toContain(TOKEN);

    const expired = harness([]);
    const old = { ...account, tokens: { ...account.tokens, expiresAt: new Date(NOW.getTime() - 1000) } };
    await expect(instagramAdapter.refreshToken!(old, { fetch: expired.fetch })).rejects.toBeInstanceOf(ReconnectError);
    expect(expired.requests()).toHaveLength(0);
  });

  it("keeps the account connected when Instagram is only down", async () => {
    for (const answer of [graphError(500, 1), timeout()]) {
      const h = harness([answer]);
      const error = await instagramAdapter.refreshToken!(account, { fetch: h.fetch }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(ReconnectError);
      expect(String(error)).not.toContain(TOKEN);
    }
  });
});

describe("instagram connect", () => {
  it("builds the authorize address without PKCE", () => {
    expect(instagramOAuth.pkce).toBe(false);
    expect(instagramOAuth.credentials).toEqual({ id: "INSTAGRAM_APP_ID", secret: "INSTAGRAM_APP_SECRET" });
    const url = new URL(instagramOAuth.authorizeUrl({ clientId: "123", redirectUri: "https://app.example.test/api/connect/instagram/callback", state: "st-1", codeChallenge: "ignored" }));
    expect(`${url.origin}${url.pathname}`).toBe("https://www.instagram.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "123",
      redirect_uri: "https://app.example.test/api/connect/instagram/callback",
      response_type: "code",
      scope: "instagram_business_basic,instagram_business_content_publish",
      state: "st-1",
    });
  });

  const exchange = (fetch: typeof globalThis.fetch, code = "AQBcode#_") =>
    instagramOAuth.exchange({ code, redirectUri: "https://app.example.test/cb", clientId: "123", clientSecret: "app-secret-xyz", fetch });

  it("trades the code for a short-lived token, then a long-lived one, then reads the account", async () => {
    const h = harness([
      raw('{"data":[{"access_token":"IGshort","user_id":17841405822304914,"permissions":"instagram_business_basic,instagram_business_content_publish"}]}'),
      json({ access_token: "IGlong", token_type: "bearer", expires_in: 5_184_000 }),
      json({ data: [{ user_id: IG, username: "shop" }] }),
    ]);
    const accounts = await exchange(h.fetch);

    const [code, long, me] = h.requests();
    expect(code?.method).toBe("POST");
    expect(code?.url).toBe("https://api.instagram.com/oauth/access_token");
    expect(code?.body).toBeInstanceOf(FormData);
    expect(Object.fromEntries((code?.body as FormData).entries())).toEqual({
      client_id: "123",
      client_secret: "app-secret-xyz",
      grant_type: "authorization_code",
      redirect_uri: "https://app.example.test/cb",
      code: "AQBcode",
    });
    expect(long?.url).toBe("https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=app-secret-xyz&access_token=IGshort");
    expect(me?.url).toBe(`${API}/me?fields=user_id%2Cusername&access_token=IGlong`);
    expect(accounts).toEqual([
      {
        externalId: IG,
        displayName: "shop",
        handle: "shop",
        tokens: { accessToken: "IGlong", refreshToken: null, expiresAt: new Date(NOW.getTime() + 5_184_000_000) },
        scopes: ["instagram_business_basic", "instagram_business_content_publish"],
        meta: { igUserId: IG, tokenUserId: "17841405822304914" },
      },
    ]);
  });

  it("accepts flat answers as well as data-wrapped ones", async () => {
    const h = harness([
      json({ access_token: "IGshort", user_id: "42" }),
      json({ access_token: "IGlong", expires_in: 5_184_000 }),
      json({ user_id: IG, username: "shop" }),
    ]);
    const [connected] = await exchange(h.fetch, "AQBcode");
    expect(connected).toMatchObject({ externalId: IG, meta: { igUserId: IG, tokenUserId: "42" } });
    expect(Object.fromEntries((h.requests()[0]?.body as FormData).entries()).code).toBe("AQBcode");
  });

  it("refuses an account that did not grant publishing", async () => {
    const h = harness([json({ data: [{ access_token: "IGshort", user_id: "42", permissions: "instagram_business_basic" }] })]);
    const error = await exchange(h.fetch).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConnectError);
    expect(error).toMatchObject({ code: "denied" });
    expect(h.requests()).toHaveLength(1);
  });

  it("reports network trouble and refusals without the secret or tokens", async () => {
    const down = harness([new TypeError("fetch failed https://graph.instagram.com/?client_secret=app-secret-xyz")]);
    const network = await exchange(down.fetch).catch((caught: unknown) => caught);
    expect(network).toMatchObject({ code: "network" });
    expect(String(network)).not.toContain("app-secret-xyz");

    const refused = harness([json({ access_token: "IGshort", user_id: "42" }), graphError(400, 100)]);
    const failed = await exchange(refused.fetch).catch((caught: unknown) => caught);
    expect(failed).toBeInstanceOf(ConnectError);
    expect(failed).toMatchObject({ code: "failed" });
    expect(String(failed)).not.toContain("app-secret-xyz");
    expect(String(failed)).not.toContain("IGshort");
  });
});
