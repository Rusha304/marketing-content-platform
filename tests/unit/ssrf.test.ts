import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPublicAddress, localExceptions, publicFetch, readCapped, safeFetch, SsrfError } from "@/lib/security/ssrf";

let server: Server;
let other: Server;
let base: string;
let otherBase: string;
let allow: Set<string>;

function listen(handler: Parameters<typeof createServer>[1]): Promise<Server> {
  return new Promise((resolve) => {
    const s = createServer(handler);
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

beforeAll(async () => {
  other = await listen((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<p>secret internal page</p>");
  });
  otherBase = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;

  server = await listen((req, res) => {
    const send = (type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(200, { "content-type": type, ...headers });
      res.end(body);
    };
    switch (req.url) {
      case "/page":
        return send("text/html; charset=utf-8", "<p>hello</p>");
      case "/to-private":
        res.writeHead(302, { location: `${otherBase}/secret` });
        return res.end();
      case "/to-metadata":
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
        return res.end();
      case "/relative":
        res.writeHead(301, { location: "/page" });
        return res.end();
      case "/loop":
        res.writeHead(302, { location: "/loop" });
        return res.end();
      case "/binary":
        return send("application/octet-stream", "x");
      case "/big":
        return send("text/html", Buffer.alloc(6 * 1024 * 1024, 97));
      case "/bomb":
        return send("text/html", gzipSync(Buffer.alloc(50 * 1024 * 1024, 97)), { "content-encoding": "gzip" });
      case "/slow":
        res.writeHead(200, { "content-type": "text/html" });
        res.write("<p>");
        return; // never finishes
      default:
        res.writeHead(404);
        return res.end();
    }
  });
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  allow = new Set([`127.0.0.1:${port}`]);
});

afterAll(() => {
  server.closeAllConnections();
  other.closeAllConnections();
  server.close();
  other.close();
});

const blocked = async (promise: Promise<unknown>, code?: SsrfError["code"]) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(SsrfError);
  if (code) expect((error as SsrfError).code).toBe(code);
};

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "fd00:ec2::254",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::7f00:1",
  ])("refuses %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(["93.184.215.14", "2606:2800:21f:cb07:6820:80da:af6b:8b2c"])("allows %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});

describe("safeFetch", () => {
  it.each([
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0177.0.0.1/",
    "http://0x7f000001/",
    "http://127.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::127.0.0.1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://localhost/",
    "http://LOCALHOST./",
    "http://app.localhost/",
    "http://metadata.google.internal/",
    "file:///etc/passwd",
    "http://user:pass@example.test/",
    "http://example.test:8080/",
  ])("refuses %s", async (url) => {
    await blocked(safeFetch(url));
  });

  it("refuses a name that resolves to a private address", async () => {
    await blocked(
      safeFetch("http://looks-public.test/", {
        resolve: async () => [{ address: "10.0.0.5", family: 4 }],
      }),
    );
  });

  it("refuses a name with any private record, so rebinding cannot pick it", async () => {
    await blocked(
      safeFetch("http://rebind.test/", {
        resolve: async () => [
          { address: "93.184.215.14", family: 4 },
          { address: "127.0.0.1", family: 4 },
        ],
      }),
    );
  });

  it("fetches an allowed page", async () => {
    const page = await safeFetch(`${base}/page`, { allowLocal: allow });
    expect(page.contentType).toBe("text/html");
    expect(page.body.toString()).toBe("<p>hello</p>");
  });

  it("follows a relative redirect", async () => {
    const page = await safeFetch(`${base}/relative`, { allowLocal: allow });
    expect(page.url).toBe(`${base}/page`);
  });

  it("refuses a redirect to a private address or the metadata service", async () => {
    await blocked(safeFetch(`${base}/to-private`, { allowLocal: allow }));
    await blocked(safeFetch(`${base}/to-metadata`, { allowLocal: allow }));
  });

  it("stops after three redirects", async () => {
    await blocked(safeFetch(`${base}/loop`, { allowLocal: allow }), "too_many_redirects");
  });

  it("refuses anything but a web page", async () => {
    await blocked(safeFetch(`${base}/binary`, { allowLocal: allow }), "content_type");
  });

  it("refuses pages over 5 MB, including compressed ones", async () => {
    await blocked(safeFetch(`${base}/big`, { allowLocal: allow }), "too_large");
    await blocked(safeFetch(`${base}/bomb`, { allowLocal: allow }), "too_large");
  });

  it("gives up on a page that never finishes", async () => {
    const error = await safeFetch(`${base}/slow`, { allowLocal: allow, timeoutMs: 500 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
  });

  it("refuses a page that is missing", async () => {
    await blocked(safeFetch(`${base}/missing`, { allowLocal: allow }), "http_status");
  });
});

describe("publicFetch", () => {
  it.each(["http://127.0.0.1/", "https://localhost/xrpc/x", "http://169.254.169.254/latest/meta-data/", "https://[::1]/", "https://pds.internal/", "https://example.test:8443/"])(
    "refuses %s before connecting",
    async (url) => {
      await blocked(publicFetch(url));
    },
  );
});

describe("readCapped", () => {
  const stream = (sizes: number[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const size of sizes) controller.enqueue(new Uint8Array(size).fill(65));
        controller.close();
      },
    });

  it("reads a body up to the limit", async () => {
    expect((await readCapped(stream([400, 600]), 1000)).byteLength).toBe(1000);
    expect((await readCapped(null, 10)).byteLength).toBe(0);
  });

  it("refuses a body that grows past the limit, without reading the rest", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    await blocked(readCapped(endless, 10_000), "too_large");
    expect(pulled).toBeLessThan(20);
    await blocked(readCapped(stream([600, 600]), 1000), "too_large");
  });
});

describe("localExceptions", () => {
  it("allows exact ip:port pairs while the app runs locally", () => {
    expect(localExceptions("127.0.0.1:3999, junk, localhost:3000", "http://localhost:3000")).toEqual(
      new Set(["127.0.0.1:3999"]),
    );
  });

  it("is ignored when the app runs anywhere else", () => {
    expect(localExceptions("127.0.0.1:3999", "https://app.example.test")).toEqual(new Set());
    expect(localExceptions(undefined, "http://localhost:3000")).toEqual(new Set());
  });
});
