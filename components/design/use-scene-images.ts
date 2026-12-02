"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadImage } from "@/lib/design/browser/export";
import type { SceneImages } from "@/lib/design/render";

/**
 * Loads the photos and logo a design draws. Photos are kept by asset id, not
 * by link: pages that refresh themselves get freshly signed links for the
 * same photo, which must not reload it or redraw the canvas. A photo that
 * cannot load (deleted, or its link ran out) draws nothing.
 */
export function useSceneImages(photoUrls: Record<string, string>, logoUrl: string | null): { images: SceneImages; loading: boolean } {
  const [photos, setPhotos] = useState<Record<string, HTMLImageElement | null>>({});
  const pending = useRef(new Set<string>());
  useEffect(() => {
    for (const [id, url] of Object.entries(photoUrls)) {
      if (id in photos || pending.current.has(id)) continue;
      pending.current.add(id);
      loadImage(url)
        .catch(() => null)
        .then((image) => {
          pending.current.delete(id);
          setPhotos((loaded) => ({ ...loaded, [id]: image }));
        });
    }
  }, [photoUrls, photos]);

  // The logo's link changes with each signing too; its path stays the same.
  const logoKey = logoUrl ? (logoUrl.split("?")[0] ?? logoUrl) : null;
  const [logo, setLogo] = useState<{ key: string; image: HTMLImageElement | null } | null>(null);
  useEffect(() => {
    if (!logoUrl || !logoKey || logo?.key === logoKey) return;
    let live = true;
    loadImage(logoUrl)
      .catch(() => null)
      .then((image) => {
        if (live) setLogo({ key: logoKey, image });
      });
    return () => {
      live = false;
    };
  }, [logoUrl, logoKey, logo?.key]);

  const ids = Object.keys(photoUrls);
  const loading = ids.some((id) => !(id in photos)) || (logoKey !== null && logo?.key !== logoKey);
  const images = useMemo<SceneImages>(() => {
    const ready: SceneImages["photos"] = {};
    for (const [id, image] of Object.entries(photos)) if (image) ready[id] = image;
    return { photos: ready, logo: logoKey && logo?.key === logoKey ? logo.image : null };
  }, [photos, logo, logoKey]);
  return { images, loading };
}
