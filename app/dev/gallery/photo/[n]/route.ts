import { readFile } from "node:fs/promises";
import path from "node:path";
import { GALLERY_PHOTO_COUNT, galleryEnabled } from "@/lib/dev/gallery";
import { env } from "@/lib/env";

/**
 * The gallery's sample photos, from the git-ignored .gallery-photos/ folder
 * that scripts/gallery-photos.sh fills. Only a number from 1 to the photo
 * count is accepted, so no part of the request ever becomes a path.
 */
export async function GET(_request: Request, { params }: RouteContext<"/dev/gallery/photo/[n]">) {
  if (!galleryEnabled(env())) return new Response("Not found", { status: 404 });
  const { n } = await params;
  const index = Number(n);
  if (!/^\d+$/.test(n) || index < 1 || index > GALLERY_PHOTO_COUNT) return new Response("Not found", { status: 404 });
  try {
    const bytes = await readFile(path.join(process.cwd(), ".gallery-photos", `${index}.jpg`));
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" },
    });
  } catch {
    // Not made yet: scripts/gallery-photos.sh makes them.
    return new Response("Run scripts/gallery-photos.sh to add the gallery photos.", { status: 404 });
  }
}
