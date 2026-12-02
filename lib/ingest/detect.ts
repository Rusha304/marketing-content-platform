import { fileTypeFromBuffer } from "file-type";
import { ACCEPTED_TYPES, isAcceptedMime, type AcceptedMime, type UploadKind } from "@/lib/config";

export interface Detected {
  mime: AcceptedMime;
  kind: UploadKind;
}

/**
 * The file's real type, from its bytes rather than its name or what the
 * browser declared. Office files need the whole buffer to be told apart from
 * plain ZIP archives. Returns null for anything the library does not accept.
 */
export async function detectFileType(bytes: Uint8Array): Promise<Detected | null> {
  const found = await fileTypeFromBuffer(bytes);
  if (!found || !isAcceptedMime(found.mime)) return null;
  return { mime: found.mime, kind: ACCEPTED_TYPES[found.mime] };
}
