import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      // The service-role client bypasses row-level security; only the job
      // runner may use it.
      "no-restricted-imports": [
        "error",
        {
          // Matches the module however it is spelled: alias or relative path.
          patterns: [
            {
              group: ["**/db/service", "**/db/service.*", "./service", "./service.*"],
              message: "Only the job runner (lib/jobs, app/api/jobs) may use the service-role client.",
              // Code the runner calls may name the client's type; it is handed the client.
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
  {
    files: ["lib/jobs/**", "app/api/jobs/**", "lib/db/service.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // Separate build folder for the design gallery's dev server.
    ".next-gallery/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "lib/db/types.ts",
    "playwright-report/**",
    "test-results/**",
    // Temporary git worktrees used while building.
    ".claude/**",
    // Local design exports, kept out of git.
    "live-test-files/**",
  ]),
]);

export default eslintConfig;
