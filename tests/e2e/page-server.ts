import { createServer } from "node:http";
import type { FullConfig } from "@playwright/test";

/**
 * Serves test web pages at 127.0.0.1:3999 (or TEST_PAGE_PORT), the one
 * address the app's URL importer may reach locally (URL_FETCH_ALLOW_LOCAL).
 * One server for the whole run, so parallel workers do not fight over the port.
 */
export const TEST_PAGE_PORT = Number(process.env.TEST_PAGE_PORT ?? 3999);

const PAGES: Record<string, string> = {
  "/autumn":
    "<html><head><title>Autumn offer</title></head><body><article><h1>Autumn offer</h1><p>Classes from $25 until 2027-10-31.</p></article></body></html>",
  // Contradicts brochure.pdf, which gives the spring sale 20% off.
  "/flyer":
    "<html><head><title>Spring flyer</title></head><body><article><h1>Spring flyer</h1><p>Spring sale: 25% off for everyone.</p></article></body></html>",
};

/**
 * The tests expect offline AI. A dev server that was already running (and is
 * reused) may have been started with real models, which would spend quota and
 * make results depend on a provider.
 */
async function refuseRealModels(baseURL: string) {
  const health = await fetch(`${baseURL}/api/health`)
    .then((response) => response.json() as Promise<{ aiMock?: boolean }>)
    .catch(() => null);
  if (health && health.aiMock !== true) {
    throw new Error(
      `The server at ${baseURL} is not in mock mode. Restart it with AI_MOCK=1 (or stop it and let the tests start one).`,
    );
  }
}

export default async function startPageServer(config: FullConfig) {
  await refuseRealModels(process.env.BASE_URL ?? config.webServer?.url ?? "http://localhost:3000");

  const server = createServer((req, res) => {
    const page = PAGES[new URL(req.url ?? "/", "http://x").pathname];
    if (!page) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(TEST_PAGE_PORT, "127.0.0.1", resolve);
  });
  return async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
}
