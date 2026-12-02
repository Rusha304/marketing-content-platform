import { isAcceptedMime } from "@/lib/config";

/**
 * Browser-side helpers for uploading to the library: the file's type, its
 * SHA-256 (to spot a duplicate before uploading) and the upload itself to a
 * signed storage URL. The server checks the stored bytes again either way.
 */

const BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

/** Browsers often report office files and MOV videos with an empty or vague type. */
export function mimeOf(file: File): string {
  if (isAcceptedMime(file.type)) return file.type;
  return BY_EXTENSION[file.name.split(".").at(-1)?.toLowerCase() ?? ""] ?? file.type;
}

export async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function put(url: string, body: Blob, publicKey: string, onProgress?: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", body);
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("apikey", publicKey);
    request.setRequestHeader("x-upsert", "false");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error(String(request.status))));
    request.onerror = () => reject(new Error("network"));
    request.send(form);
  });
}

/** The image type a file's first bytes show (PNG, JPEG or WebP), or null. */
export async function sniffImage(file: Blob): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const starts = (...bytes: number[]) => bytes.every((byte, i) => head[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  const text = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  return null;
}
