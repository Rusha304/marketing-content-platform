"use client";

import { useMemo } from "react";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useSceneImages } from "@/components/design/use-scene-images";
import type { GalleryKit, LayoutTile } from "@/lib/dev/gallery";
import { buildComposed } from "@/lib/design/layout/engine";
import { RATIOS, type Layer, type Scene } from "@/lib/design/scene";

// The same stand-in wordmark as the main gallery, so logo placement can be judged without an upload.
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120" viewBox="0 0 480 120"><circle cx="60" cy="60" r="44" fill="#c8553d"/><circle cx="60" cy="60" r="18" fill="#faf7f2"/><text x="124" y="78" font-family="Helvetica, Arial, sans-serif" font-size="52" font-weight="700" fill="#1b2326">Studio Ondo</text></svg>`;
const LOGO_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(LOGO_SVG)}`;

/**
 * The layout gallery's tiles, each with its composition in words and, in
 * amber, what the engine had to give way on (a smaller photo, a row for the
 * logo, the offer above the words) so a layout that rarely draws as chosen
 * stands out.
 */
export function LayoutGallery({ kit, logo, tiles }: { kit: GalleryKit; logo: boolean; tiles: LayoutTile[] }) {
  const scenes = useMemo(
    () =>
      tiles.map((tile): { scene: Scene } | { error: string } => {
        try {
          const built = buildComposed(tile.layout, tile.kind, tile.ratio, tile.look, tile.content);
          return { scene: { ratio: tile.ratio, background: built.background, layers: built.layers.filter((layer): layer is Layer => layer !== null), language: tile.lang } };
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error) };
        }
      }),
    [tiles],
  );
  const photoUrls = useMemo(() => {
    const urls: Record<string, string> = {};
    for (const tile of tiles) if (tile.photoId) urls[tile.photoId] = `/dev/gallery/photo/${tile.photoId.replace(/\D/g, "")}`;
    return urls;
  }, [tiles]);
  const { images, loading } = useSceneImages(photoUrls, logo ? LOGO_URL : null);

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 px-4 py-8" data-testid="layout-gallery">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Layout gallery</h1>
        <p className="text-sm text-muted-foreground">
          {tiles.length} frames, kit “{kit}”{logo ? ", with logo" : ""}. Narrow with ?seed=, count=, ratio=, kind=carousel, photo=0, typo=1, copy=short|tiny, lang=ko, kit=studio, logo=0; ?mock=1 shows the offline art director’s campaigns.
        </p>
      </header>
      <div className="flex flex-wrap items-start gap-6">
        {tiles.map((tile, index) => {
          const built = scenes[index]!;
          return (
            <figure key={tile.testId} className="flex w-[320px] flex-col gap-2">
              <div className="border">
                {"scene" in built ? (
                  <SceneCanvas scene={built.scene} images={images} loading={loading} label={tile.caption} testId={tile.testId} />
                ) : (
                  <div
                    data-testid={tile.testId}
                    data-error={built.error}
                    className="flex items-center justify-center bg-destructive/10 p-4 font-mono text-xs text-destructive"
                    style={{ aspectRatio: `${RATIOS[tile.ratio].width} / ${RATIOS[tile.ratio].height}` }}
                  >
                    {built.error}
                  </div>
                )}
              </div>
              <figcaption className="flex flex-col gap-1 text-xs">
                <span className="font-mono text-muted-foreground">
                  #{tile.seed} {tile.kind} {tile.ratio}
                </span>
                <span>{tile.caption}</span>
                {tile.fallbacks.length > 0 && <span className="text-amber-700 dark:text-amber-400">
                    Gave way: {tile.fallbacks.at(-1)} (first: {tile.fallbacks[0]})
                  </span>}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </main>
  );
}
