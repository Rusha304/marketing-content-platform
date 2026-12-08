import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LayoutGallery } from "@/app/dev/gallery/layouts/layout-gallery";
import { mockTiles } from "@/app/dev/gallery/layouts/mock-tiles";
import { galleryEnabled, layoutTiles } from "@/lib/dev/gallery";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Layout gallery", robots: { index: false } };

/**
 * Seeded random compositions drawn by the layout engine, so the variety (and
 * anything the engine had to give way on) can be judged by eye. Mock mode on
 * this machine only, like the main gallery.
 */
// Typed by hand: the generated route types only learn of a new page on the next build.
export default async function LayoutGalleryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!galleryEnabled(env())) notFound();
  const params = await searchParams;
  // ?mock=1: what the offline art director designs for a few made-up campaigns, as a mock-mode demo shows it.
  if (params.mock === "1") return <LayoutGallery kit="default" logo tiles={mockTiles(params)} />;
  const { kit, logo, tiles } = layoutTiles(params);
  return <LayoutGallery kit={kit} logo={logo} tiles={tiles} />;
}
