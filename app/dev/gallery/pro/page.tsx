import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProGallery } from "@/app/dev/gallery/pro/pro-gallery";
import { galleryEnabled } from "@/lib/dev/gallery";
import { cutoutKey } from "@/lib/design/cutout-key";
import { PRO_PHOTOS } from "@/lib/dev/pro-gallery";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Ad layout gallery", robots: { index: false } };

/**
 * The ad layouts drawn as a campaign draws them, for designers to judge.
 * Its stand-in photos come from the git-ignored .gallery-photos/ folder
 * (pro/studio.jpg, pro/cutout.png and 2.jpg); a missing one draws as the
 * brand-colour stand-in. Mock mode on this machine only.
 */
export default async function ProGalleryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!galleryEnabled(env())) notFound();
  const params = await searchParams;
  const root = path.join(process.cwd(), ".gallery-photos");
  const files: [string, string, string][] = [
    [PRO_PHOTOS.studio, "pro/studio.jpg", "image/jpeg"],
    // The studio shot's cutout, served under its cutout key as a design's links are.
    [cutoutKey(PRO_PHOTOS.studio), "pro/cutout.png", "image/png"],
    [PRO_PHOTOS.lifestyle, "2.jpg", "image/jpeg"],
  ];
  const photos: Record<string, string> = {};
  for (const [id, file, type] of files) {
    try {
      photos[id] = `data:${type};base64,${(await readFile(path.join(root, file))).toString("base64")}`;
    } catch {
      // Not made: the layout draws its brand-colour stand-in.
    }
  }
  return <ProGallery params={params} photos={photos} />;
}
