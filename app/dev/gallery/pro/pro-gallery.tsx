"use client";

import { useMemo } from "react";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useSceneImages } from "@/components/design/use-scene-images";
import { composeScene } from "@/lib/design/compose";
import { proTiles } from "@/lib/dev/pro-gallery";
import type { Scene } from "@/lib/design/scene";

// A stand-in wordmark, so the logo's place can be judged without an upload.
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="120" viewBox="0 0 420 120"><text x="0" y="84" font-family="Helvetica, Arial, sans-serif" font-size="76" font-weight="700" letter-spacing="2" fill="#1b2326">MAISON</text></svg>`;
const LOGO_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(LOGO_SVG)}`;

export function ProGallery({ params, photos }: { params: Record<string, string | string[] | undefined>; photos: Record<string, string> }) {
  // Built here: a tile carries functions (the placeholder), which cannot cross from the server.
  const tiles = useMemo(() => proTiles(params), [params]);
  const scenes = useMemo(
    () =>
      tiles.map((tile): { scene: Scene } | { error: string } => {
        try {
          return { scene: composeScene(tile.doc, tile.inputs, 0, tile.ratio) };
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error) };
        }
      }),
    [tiles],
  );
  const { images, loading } = useSceneImages(photos, LOGO_URL);
  return (
    <main id="main" className="flex flex-wrap items-start gap-6 p-6" data-testid="pro-gallery">
      {tiles.map((tile, index) => {
        const built = scenes[index]!;
        return (
          <figure key={tile.testId} className="flex w-[360px] flex-col gap-2">
            {"scene" in built ? (
              <SceneCanvas scene={built.scene} images={images} loading={loading} label={`${tile.preset}: ${tile.sample}`} testId={tile.testId} />
            ) : (
              <div data-testid={tile.testId} className="p-4 font-mono text-xs text-destructive">
                {built.error}
              </div>
            )}
            <figcaption className="font-mono text-xs">
              {tile.preset} · {tile.sample} · {tile.ratio}
            </figcaption>
          </figure>
        );
      })}
    </main>
  );
}
