import type { CSSProperties } from "react";
import { fontStack, fontWeight } from "@/lib/design/fonts";
import { RATIOS, type Layer, type Scene } from "@/lib/design/scene";

/**
 * Draws a scene with HTML, scaled to the width it is given. A stand-in until
 * the design editor (M5) draws scenes on a canvas; both read the same scene.
 */
export function SceneView({
  scene,
  label,
  logoUrl,
  imageUrls = {},
  className,
}: {
  scene: Scene;
  label: string;
  logoUrl?: string | null;
  imageUrls?: Record<string, string>;
  className?: string;
}) {
  const ratio = RATIOS[scene.ratio];
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="scene"
      data-ratio={scene.ratio}
      className={className}
      style={{
        position: "relative",
        width: "100%",
        aspectRatio: `${ratio.width} / ${ratio.height}`,
        overflow: "hidden",
        background: scene.background,
        containerType: "inline-size",
      }}
    >
      {scene.layers.map((layer) => (
        <LayerView key={layer.id} layer={layer} aspect={ratio.height / ratio.width} logoUrl={logoUrl} imageUrls={imageUrls} />
      ))}
    </div>
  );
}

function LayerView({
  layer,
  aspect,
  logoUrl,
  imageUrls,
}: {
  layer: Layer;
  /** Canvas height over width, to turn height fractions into width units. */
  aspect: number;
  logoUrl?: string | null;
  imageUrls: Record<string, string>;
}) {
  const box: CSSProperties = {
    position: "absolute",
    left: `${layer.x * 100}%`,
    top: `${layer.y * 100}%`,
    width: `${layer.width * 100}%`,
    height: `${layer.height * 100}%`,
  };

  switch (layer.type) {
    case "shape": {
      const shorter = Math.min(layer.width, layer.height * aspect) * 100;
      return (
        <div
          aria-hidden
          data-layer={layer.id}
          style={{
            ...box,
            background: layer.style.fill,
            opacity: layer.style.opacity,
            borderRadius: `${shorter * layer.style.radius}cqw`,
          }}
        />
      );
    }
    case "text":
      return (
        <div
          aria-hidden
          data-layer={layer.id}
          style={{
            ...box,
            display: "flex",
            alignItems: layer.style.align === "center" ? "center" : "flex-start",
            justifyContent: layer.style.align === "center" ? "center" : layer.style.align === "right" ? "flex-end" : "flex-start",
            textAlign: layer.style.align,
            overflow: "hidden",
            fontFamily: fontStack(layer.style.font),
            fontWeight: fontWeight(layer.style.font, layer.style.weight),
            fontSize: `${layer.style.size * 100}cqw`,
            lineHeight: layer.style.lineHeight,
            color: layer.style.color,
            // Korean wraps between words, as people write it.
            wordBreak: "keep-all",
            overflowWrap: "anywhere",
          }}
        >
          <span>{layer.text}</span>
        </div>
      );
    case "logo":
    case "image": {
      const src = layer.type === "logo" ? logoUrl : layer.assetId ? imageUrls[layer.assetId] : undefined;
      if (!src) return null;
      return (
        // Signed, short-lived storage links; next/image would need the host configured.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          data-layer={layer.id}
          src={src}
          style={{ ...box, objectFit: layer.style.fit, objectPosition: layer.type === "logo" ? "left center" : "center" }}
        />
      );
    }
  }
}
