"use client";

import "@/components/design/brand-fonts";
import { useEffect, useRef, useState } from "react";
import { Ellipse, Image as KonvaImage, Layer, Line, Rect, Ring, Shape, Stage, Star, Text } from "react-konva";
import { prepareInBrowser } from "@/lib/design/browser/export";
import { fontStack, fontWeight } from "@/lib/design/fonts";
import { nodeSpecs, type NodeSpec, type PreparedScene, type SceneImages } from "@/lib/design/render";
import { RATIOS, type Scene } from "@/lib/design/scene";

/**
 * Draws one spec; the export draws the same specs with plain Konva (see
 * `konvaNode`). Each kind is one Konva class given the spec's attributes as
 * they are, so any change to how a layer looks belongs in `nodeSpecs`.
 */
export function SpecNode({ spec }: { spec: NodeSpec }) {
  switch (spec.kind) {
    case "rect":
      return <Rect id={spec.id} {...spec.attrs} />;
    case "ellipse":
      return <Ellipse id={spec.id} {...spec.attrs} />;
    case "star":
      return <Star id={spec.id} {...spec.attrs} />;
    case "ring":
      return <Ring id={spec.id} {...spec.attrs} />;
    case "blob":
      return <Line id={spec.id} {...spec.attrs} />;
    case "pattern":
    case "clipped":
      return <Shape id={spec.id} {...spec.attrs} />;
    case "image":
      return <KonvaImage id={spec.id} {...spec.attrs} />;
    case "text":
      return <Text id={spec.id} {...spec.attrs} />;
  }
}

/** What the fitting decided for each text layer, for tests and for warnings. */
export function fitSummary(prepared: PreparedScene) {
  return Object.fromEntries(
    prepared.scene.layers.flatMap((layer) => {
      const fit = prepared.text[layer.id];
      if (layer.type !== "text" || !fit) return [];
      return [
        [
          layer.id,
          {
            lines: fit.lines,
            size: Math.round(fit.size * 100) / 100,
            truncated: fit.truncated,
            font: `${fontWeight(layer.style.font, layer.style.weight, layer.text, prepared.scene.language)} ${fit.size}px ${fontStack(layer.style.font, layer.text, prepared.scene.language)}`,
            boxWidth: layer.width * prepared.width,
            boxHeight: layer.height * prepared.height,
            height: fit.height,
          },
        ],
      ];
    }),
  );
}

/** Keeps a prepared scene for `scene`, redone when the scene or its images change. */
export function usePreparedScene(scene: Scene, images: SceneImages, enabled = true) {
  const [prepared, setPrepared] = useState<{ scene: Scene; images: SceneImages; result: PreparedScene } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    prepareInBrowser(scene, images).then((result) => {
      if (live) setPrepared({ scene, images, result });
    });
    return () => {
      live = false;
    };
  }, [scene, images, enabled]);
  // A result for an older scene is still shown while the new one is fitted, so nothing flickers.
  return { prepared: prepared?.result ?? null, current: prepared?.scene === scene && prepared.images === images };
}

/** The width an element is drawn at, followed as it resizes. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry?.contentRect.width ?? 0)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/**
 * A scene drawn on a canvas at the width of its container. Not interactive:
 * the editor adds selection and dragging on top of the same drawing.
 */
export function SceneCanvas({
  scene,
  images,
  loading = false,
  label,
  className,
  testId = "scene",
}: {
  scene: Scene;
  images: SceneImages;
  /** True while photos are still loading: nothing is drawn yet, so nothing jumps. */
  loading?: boolean;
  label: string;
  className?: string;
  testId?: string;
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const { prepared, current } = usePreparedScene(scene, images, !loading);
  const ratio = RATIOS[scene.ratio];
  const scale = prepared ? width / prepared.width : 1;

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      data-testid={testId}
      data-ratio={scene.ratio}
      data-ready={Boolean(prepared && current)}
      data-truncated={prepared?.truncated.join(",") ?? ""}
      data-fit={prepared && current ? JSON.stringify(fitSummary(prepared)) : undefined}
      className={className}
      style={{ position: "relative", width: "100%", aspectRatio: `${ratio.width} / ${ratio.height}`, background: scene.background }}
    >
      {prepared && width > 0 && (
        <Stage width={width} height={(width * prepared.height) / prepared.width} scaleX={scale} scaleY={scale} listening={false}>
          <Layer listening={false}>
            {nodeSpecs(prepared, images).map((spec) => (
              <SpecNode key={spec.id} spec={spec} />
            ))}
          </Layer>
        </Stage>
      )}
    </div>
  );
}
