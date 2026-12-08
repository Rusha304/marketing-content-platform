import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const fromRoot = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

const alias = {
  "@": fromRoot("./"),
  // Next resolves this marker itself; outside Next it has to be a no-op.
  "server-only": fromRoot("./tests/stubs/server-only.ts"),
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          // Tests never call real AI providers or social networks, whatever
          // .env.local says.
          env: { AI_MOCK: "1", CHANNELS_MOCK: "1", REVIEW_PREVIEWS: "skip" },
          include: ["tests/unit/**/*.test.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "rls",
          environment: "node",
          // No browser draws previews here: the review reads the layout alone.
          env: { AI_MOCK: "1", CHANNELS_MOCK: "1", REVIEW_PREVIEWS: "skip" },
          include: ["tests/rls/**/*.test.ts"],
          setupFiles: ["./tests/rls/setup.ts"],
          fileParallelism: false,
          testTimeout: 15_000,
          hookTimeout: 30_000,
        },
      },
      {
        // On demand only (pnpm seed:demo): fills the local database with a
        // demo workspace, in mock mode. The setup refuses anything not local.
        resolve: { alias },
        test: {
          name: "seed",
          environment: "node",
          env: { AI_MOCK: "1", CHANNELS_MOCK: "1", REVIEW_PREVIEWS: "skip" },
          include: ["scripts/seed/**/*.seed.ts"],
          setupFiles: ["./tests/rls/setup.ts"],
          fileParallelism: false,
          testTimeout: 300_000,
          hookTimeout: 60_000,
        },
      },
      {
        // On demand only (pnpm test:evals): these call real AI providers.
        resolve: { alias },
        test: {
          name: "evals",
          environment: "node",
          include: ["tests/evals/**/*.eval.ts"],
          setupFiles: ["./tests/evals/setup.ts"],
          fileParallelism: false,
          testTimeout: 180_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
