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

