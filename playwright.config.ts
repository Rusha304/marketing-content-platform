import { defineConfig, devices } from "@playwright/test";

const isCI = Boolean(process.env.CI);
// BASE_URL runs the tests against a deployed app instead of a local server.
const deployed = process.env.BASE_URL;
const baseURL = deployed ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/page-server.ts",
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  // A dev server compiling while other tests run, or a deployment far away, can take a few seconds to answer.
  expect: { timeout: 10_000 },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: deployed
    ? undefined
    : {
        command: isCI ? "pnpm build && pnpm start" : "pnpm dev",
        url: baseURL,
        reuseExistingServer: !isCI,
        timeout: 180_000,
        env: { AI_MOCK: "1", CHANNELS_MOCK: "1", AUTH_MOCK: "1" },
      },
});
