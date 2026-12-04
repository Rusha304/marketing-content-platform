import { defineConfig, devices } from "@playwright/test";

/**
 * Screenshots of the design gallery (/dev/gallery) for designers to review:
 * not a pass/fail comparison, so no baselines. Runs against a dev server
 * that is already up, in mock mode on localhost (see the spec for how to
 * start one).
 */
export default defineConfig({
  testDir: "./tests/visual",
  reporter: "list",
  // Hundreds of canvases fitting their text take a while on a cold dev server.
  timeout: 15 * 60_000,
  expect: { timeout: 60_000 },
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:3100", trace: "off" },
  // Twice the pixels, so type and fine patterns can be judged.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], deviceScaleFactor: 2 } }],
});
