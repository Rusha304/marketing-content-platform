const MB = 1024 * 1024;

export const limits = {
  upload: {
    documentBytes: 20 * MB,
    imageBytes: 10 * MB,
    videoBytes: 50 * MB,
    videoSeconds: 90,
  },
  workspaceStorageBytes: 300 * MB,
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
