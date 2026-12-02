import dns from "node:dns";
import type { LookupAddress } from "node:dns";
import net from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch as undiciFetch } from "undici";

/**
 * The only way the server fetches a URL a person typed in. It refuses private,
 * loopback, link-local and cloud-metadata addresses; checks the address it
 * actually connects to (so DNS rebinding cannot swap it after the check);
 * re-checks every redirect (at most three); and enforces a deadline, a size
 * limit and a content-type allowlist.
 */

export class SsrfError extends Error {
  constructor(
    message: string,
    readonly code:
      | "blocked"
      | "too_many_redirects"
      | "bad_redirect"
      | "http_status"
      | "content_type"
      | "too_large" = "blocked",
  ) {
    super(message);
    this.name = "SsrfError";
  }
}

const IPV4_COMPATIBLE = ipaddr.parse("::");
const BLOCKED_NAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "instance-data",
  "instance-data.ec2.internal",
]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const DEFAULT_PORTS = new Set(["", "80", "443"]);

export const PAGE_TYPES = new Set(["text/html", "application/xhtml+xml", "text/plain"]);

/** Only ordinary public unicast addresses are allowed. */
export function isPublicAddress(ip: string): boolean {
  let address: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    address = ipaddr.process(ip);
  } catch {
    return false;
  }
  // ipaddr.js calls the old IPv4-compatible range (::/96) unicast.
  if (address.kind() === "ipv6" && (address as ipaddr.IPv6).match(IPV4_COMPATIBLE, 96)) return false;
  return address.range() === "unicast";
}

const normalizeHost = (host: string) => host.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();

type Resolve = (hostname: string, family: number, hints: number) => Promise<LookupAddress[]>;

const defaultResolve: Resolve = (hostname, family, hints) =>
  dns.promises.lookup(hostname, { all: true, family, hints, order: "verbatim" });

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * The connection's own DNS lookup. Checking here pins the address: the
 * socket connects to exactly what was checked. A name with any non-public
 * record is refused outright.
 */
export function createSafeLookup(resolve: Resolve = defaultResolve) {
  return (hostname: string, options: dns.LookupOptions, callback: LookupCallback) => {
    resolve(hostname, Number(options.family ?? 0), options.hints ?? 0).then(
      (addresses) => {
        if (addresses.length === 0) {
          callback(new SsrfError(`No addresses for ${hostname}`), []);
          return;
        }
        const bad = addresses.find((entry) => !isPublicAddress(entry.address));
        if (bad) {
          callback(new SsrfError(`${hostname} resolves to a blocked address`), []);
          return;
        }
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0]!.address, addresses[0]!.family);
      },
      (error: NodeJS.ErrnoException) => callback(error, []),
    );
  };
}

export interface SafeFetchOptions {
  /** Exact "ip:port" pairs that skip the checks; see `localExceptions`. */
  allowLocal?: ReadonlySet<string>;
  resolve?: Resolve;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  allowedTypes?: ReadonlySet<string>;
}

export interface FetchedPage {
  url: string;
  contentType: string;
  body: Buffer;
}

function assertAllowed(url: URL, allowLocal: ReadonlySet<string>) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfError(`Only web addresses can be added, not ${url.protocol}`);
  }
  if (url.username || url.password) throw new SsrfError("Addresses with a username or password are not allowed");
  const host = normalizeHost(url.hostname);
  if (net.isIP(host) && allowLocal.has(`${host}:${url.port}`)) return;
  if (!DEFAULT_PORTS.has(url.port)) throw new SsrfError(`Port ${url.port} is not allowed`);
  if (BLOCKED_NAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new SsrfError(`${host} is not allowed`);
  }
  // Connections to IP literals skip the DNS lookup, so they are checked here.
  if (net.isIP(host) && !isPublicAddress(host)) throw new SsrfError(`${host} is not a public address`);
}

export async function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<FetchedPage> {
  const {
    allowLocal = new Set<string>(),
    resolve,
    maxBytes = 5 * 1024 * 1024,
    timeoutMs = 10_000,
    maxRedirects = 3,
    allowedTypes = PAGE_TYPES,
  } = options;

  const agent = new Agent({
    connect: { lookup: createSafeLookup(resolve), timeout: 5_000 },
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
  });
  // One deadline for the whole request, redirects and body included.
  const signal = AbortSignal.timeout(timeoutMs);

  try {
    let url = new URL(input);
    for (let hop = 0; ; hop++) {
      assertAllowed(url, allowLocal);

      let response: Awaited<ReturnType<typeof undiciFetch>>;
      try {
        response = await undiciFetch(url, {
          redirect: "manual",
          dispatcher: agent,
          signal,
          headers: { accept: [...allowedTypes].join(", "), "user-agent": "Mozilla/5.0 (compatible; library-import)" },
        });
      } catch (error) {
        // A refusal inside the lookup arrives wrapped in "fetch failed".
        if (error instanceof Error && error.cause instanceof SsrfError) throw error.cause;
        throw error;
      }

      if (REDIRECTS.has(response.status)) {
        await response.body?.cancel();
        if (hop >= maxRedirects) throw new SsrfError("Too many redirects", "too_many_redirects");
        const location = response.headers.get("location");
        if (!location) throw new SsrfError("A redirect without a destination", "bad_redirect");
        url = new URL(location, url);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new SsrfError(`The page answered ${response.status}`, "http_status");
      }

      const contentType = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (!allowedTypes.has(contentType)) {
        await response.body?.cancel();
        throw new SsrfError(`Not a web page (${contentType || "no type"})`, "content_type");
      }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel();
        throw new SsrfError("The page is too large", "too_large");
      }

      // Counted after decompression, so a small compressed bomb cannot grow past the limit.
      const chunks: Uint8Array[] = [];
      let total = 0;
      if (response.body) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw new SsrfError("The page is too large", "too_large");
          }
          chunks.push(value);
        }
      }
      return { url: url.href, contentType, body: Buffer.concat(chunks) };
    }
  } finally {
    await agent.close().catch(() => {});
  }
}

/**
 * Exact "ip:port" pairs the fetcher may reach despite being local, for tests
 * that serve a page from this machine. Honoured only while the app itself
 * runs on a loopback address, so a deployment can never use it.
 */
export function localExceptions(configured: string | undefined, appUrl: string): Set<string> {
  if (!configured) return new Set();
  const appHost = normalizeHost(new URL(appUrl).hostname);
  if (!["localhost", "127.0.0.1", "::1"].includes(appHost)) return new Set();
  return new Set(
    configured
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => /^(\d{1,3}(\.\d{1,3}){3}):\d{1,5}$/.test(entry)),
  );
}

let publicAgent: Agent | undefined;

/** API answers (XRPC, DID documents) are small; anything bigger is refused. */
export const PUBLIC_FETCH_MAX_BYTES = 1024 * 1024;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

/** Reads a body up to `max` bytes, counted after decompression, so a small compressed answer cannot grow past it. */
export async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) return new Uint8Array(new ArrayBuffer(0));
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new SsrfError("The answer is too large", "too_large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * A fetch for API calls to a host a person chose (a Bluesky PDS named in a DID
 * document they control). Like `safeFetch`, it connects only to public
 * addresses, checked at connect time, and caps the answer's size; it refuses
 * redirects outright. The answer comes back already read, as a plain Response.
 */
export const publicFetch: typeof fetch = async (input, init) => {
  publicAgent ??= new Agent({ connect: { lookup: createSafeLookup(), timeout: 5_000 } });
  const url = new URL(input instanceof Request ? input.url : String(input));
  assertAllowed(url, new Set());
  let response: Awaited<ReturnType<typeof undiciFetch>>;
  try {
    // undici's own fetch, so the agent and the request share one implementation.
    response = await undiciFetch(url, { ...(init as Parameters<typeof undiciFetch>[1]), redirect: "error", dispatcher: publicAgent });
  } catch (error) {
    if (error instanceof Error && error.cause instanceof SsrfError) throw error.cause;
    throw error;
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > PUBLIC_FETCH_MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new SsrfError("The answer is too large", "too_large");
  }
  const bytes = await readCapped(response.body as ReadableStream<Uint8Array> | null, PUBLIC_FETCH_MAX_BYTES);
  const headers = new Headers([...response.headers]);
  // The body is already decompressed: it must not be read as compressed again.
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(NULL_BODY_STATUS.has(response.status) ? null : bytes, { status: response.status, statusText: response.statusText, headers });
};
