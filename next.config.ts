import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  agentRules: false,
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
