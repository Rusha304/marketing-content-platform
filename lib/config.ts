const MB = 1024 * 1024;

export const limits = {
  upload: {
    documentBytes: 20 * MB,
    imageBytes: 10 * MB,
    videoBytes: 50 * MB,
    videoSeconds: 90,
  },
  workspaceStorageBytes: 300 * MB,
  ingest: {
    /** Pages or slides read from one document. */
    maxPages: 300,
    /** Chunks kept per source, to stay inside the free database. */
    maxChunks: 400,
    /** Chunks sent in one fact-extraction call. */
    factBatchChunks: 6,
    /** Chunks embedded in one call. */
    embedBatch: 64,
    /** Keyframes taken from a video in the browser. */
    keyframes: 5,
  },
  chunk: {
    targetTokens: 800,
    overlapTokens: 100,
  },
  library: {
    /** Sources listed per page. */
    pageSize: 50,
    /** Assets shown per page; previews are full images, so fewer. */
    assetPageSize: 24,
  },
  ai: {
    /**
     * Drafts, transcreations and rewrites a workspace is expected to manage
     * in a day on free model tiers (the spec assumes about 20 on the stronger
     * model). Shown as "generations left today"; providers enforce the real limit.
     */
    dailyGenerations: 20,
    /** Model checks of claims per day; skipped beyond this. */
    dailyClaimChecks: 100,
    /** Second readings of fact sources per day; the rule-based pass stands in beyond this. */
    dailyFactCrosschecks: 200,
  },
  jobs: {
    /** A tick stops claiming new jobs after this long. */
    tickBudgetMs: 200_000,
    batch: 5,
  },
} as const;

export type UploadKind = "document" | "image" | "video";

export function maxUploadBytes(kind: UploadKind): number {
  switch (kind) {
    case "document":
      return limits.upload.documentBytes;
    case "image":
      return limits.upload.imageBytes;
    case "video":
      return limits.upload.videoBytes;
  }
}

/** What the library accepts, by MIME type. */
export const ACCEPTED_TYPES = {
  "application/pdf": "document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "document",
  "image/png": "image",
  "image/jpeg": "image",
  "image/webp": "image",
  "video/mp4": "video",
  "video/quicktime": "video",
} as const satisfies Record<string, UploadKind>;

export type AcceptedMime = keyof typeof ACCEPTED_TYPES;

export function isAcceptedMime(mime: string): mime is AcceptedMime {
  return Object.hasOwn(ACCEPTED_TYPES, mime);
}

/**
 * How long a signed link to a private file works. Short, because taking
 * someone's access away cannot reach a link they already hold.
 */
export const SIGNED_URL_SECONDS = 600;
