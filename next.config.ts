import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  agentRules: false,
  // A second dev server (the design gallery's, on another port) needs its own
  // build folder: two servers sharing .next lock each other out.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // Bundling breaks officeparser's named exports, and it loads optional
  // dependencies lazily, so it runs from node_modules instead.
  serverExternalPackages: ["officeparser"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
};

export default createNextIntlPlugin("./i18n/request.ts")(nextConfig);
