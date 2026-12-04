import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Gallery } from "@/app/dev/gallery/gallery";
import { galleryEnabled, galleryTiles } from "@/lib/dev/gallery";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Design gallery", robots: { index: false } };

/**
 * Every design in every ratio and variant, for designers and the visual spec
 * (tests/visual/gallery.spec.ts). Mock mode on this machine only; anywhere
 * else the page does not exist.
 */
export default async function GalleryPage({ searchParams }: PageProps<"/dev/gallery">) {
  if (!galleryEnabled(env())) notFound();
  const { kit, logo, tiles } = galleryTiles(await searchParams);
  return <Gallery kit={kit} logo={logo} tiles={tiles} />;
}
