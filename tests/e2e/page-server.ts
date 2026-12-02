import { createServer } from "node:http";

/**
 * Serves test web pages at 127.0.0.1:3999, the one address the app's URL
 * importer may reach locally (URL_FETCH_ALLOW_LOCAL). One server for the whole
 * run, so parallel workers do not fight over the port.
 */
const PAGES: Record<string, string> = {
  "/autumn":
    "<html><head><title>Autumn offer</title></head><body><article><h1>Autumn offer</h1><p>Classes from $25 until 2027-10-31.</p></article></body></html>",
};

export default async function startPageServer() {
  const server = createServer((req, res) => {
    const page = PAGES[new URL(req.url ?? "/", "http://x").pathname];
    if (!page) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(3999, "127.0.0.1", resolve);
  });
  return async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
}
