"use client";

import { useMemo } from "react";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useSceneImages } from "@/components/design/use-scene-images";
import type { GalleryKit, GalleryTile } from "@/lib/dev/gallery";
import { RATIOS, type Scene } from "@/lib/design/scene";
import { buildScene } from "@/lib/design/templates";

// A stand-in wordmark for logo=1, so logo placement can be judged without an upload.
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120" viewBox="0 0 480 120"><circle cx="60" cy="60" r="44" fill="#c8553d"/><circle cx="60" cy="60" r="18" fill="#faf7f2"/><text x="124" y="78" font-family="Helvetica, Arial, sans-serif" font-size="52" font-weight="700" fill="#1b2326">Studio Ondo</text></svg>`;
const LOGO_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(LOGO_SVG)}`;

/**
 * The gallery's tiles. Scenes are built once per set of tiles: the canvas
 * refits whenever a scene object changes, and is only "ready" once the scene
 * it fitted is the one it is showing.
 */
export function Gallery({ kit, logo, tiles }: { kit: GalleryKit; logo: boolean; tiles: GalleryTile[] }) {
  // One design that throws (say, a template listed before its design is
  // written) shows as an error tile rather than taking the whole page down.
  const scenes = useMemo(
    () =>
      tiles.map((tile): { scene: Scene } | { error: string } => {
        try {
          return { scene: { ...buildScene(tile.template, tile.kind, tile.ratio, tile.look, tile.content), language: tile.lang } };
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
    <main
      id="main"
      className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 px-4 py-8"
      data-testid="gallery"
      // The visual spec compares these, since a photo that fails to load draws nothing and no error.
      data-photos-wanted={Object.keys(photoUrls).length}
      data-photos-loaded={loading ? -1 : Object.keys(images.photos).length}
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Design gallery</h1>
        <p className="text-sm text-muted-foreground">
          {tiles.length} frames, kit “{kit}”{logo ? ", with logo" : ""}. Narrow with ?template=, kind=, ratio=, photo=1|0, lang=en|ko, kit=default|studio, logo=1.
        </p>
      </header>
      <div className="flex flex-wrap items-start gap-6">
        {tiles.map((tile, index) => {
          const built = scenes[index]!;
          return (
            <figure key={tile.testId} className="flex w-[360px] flex-col gap-2">
              {/* Square corners: the screenshot is the frame as exported, not as the app shows it. */}
              <div className="border">
                {"scene" in built ? (
                  <SceneCanvas
                    scene={built.scene}
                    images={images}
                    loading={loading}
                    label={`${tile.template} ${tile.kind} ${tile.ratio}`}
                    testId={tile.testId}
                  />
                ) : (
                  // Ready, so the spec shoots it: a missing design should be seen, not skipped.
                  <div
                    data-testid={tile.testId}
                    data-ready="true"
                    data-error={built.error}
                    className="flex items-center justify-center bg-destructive/10 p-4 font-mono text-xs text-destructive"
                    style={{ aspectRatio: `${RATIOS[tile.ratio].width} / ${RATIOS[tile.ratio].height}` }}
                  >
                    {built.error}
                  </div>
                )}
              </div>
              <figcaption className="font-mono text-xs text-muted-foreground">{tile.testId.replace(/^tile-/, "")}</figcaption>
            </figure>
          );
        })}
      </div>
    </main>
  );
}
