import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  agentRules: false,
  // A second dev server (the design gallery's, on another port) needs its own
  // build folder: two servers sharing .next lock each other out.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // Bundling breaks officeparser's named exports, and it loads optional
  // dependencies lazily, so it runs from node_modules instead.
  // @napi-rs/canvas (the server's drawing of posts) loads a native binary
  // for the platform it runs on, so it is required from node_modules too.
  serverExternalPackages: ["officeparser", "@napi-rs/canvas"],
  // The job runner draws posts with the brand fonts, read from the same
  // stylesheets and files the browser loads (lib/design/server/fonts.ts):
  // only the weights the app uses, in woff2.
  outputFileTracingIncludes: {
    "/api/jobs/tick": [
      "./node_modules/@fontsource/*/{400,700}.css",
      "./node_modules/@fontsource/*/files/*-{400,700}-normal.woff2",
      "./node_modules/@fontsource-variable/*/wght.css",
      "./node_modules/@fontsource-variable/*/files/*-wght-normal.woff2",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
};

export default createNextIntlPlugin("./i18n/request.ts")(nextConfig);
