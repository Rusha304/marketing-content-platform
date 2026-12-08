"use client";

import type Konva from "konva";
import { useEffect, useRef, useState } from "react";
import { Group, Layer, Rect, Stage, Transformer } from "react-konva";
import { fitSummary, SpecNode, useWidth } from "@/components/design/scene-canvas";
import { fontStack } from "@/lib/design/fonts";
import { CANVAS_ID, nodeSpecs, washedImage, type NodeSpec, type PreparedScene, type SceneImages } from "@/lib/design/render";
import type { Layer as SceneLayer } from "@/lib/design/scene";

export interface Geometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A spec moved so it is drawn relative to its layer's group. */
function relative(spec: NodeSpec, origin: { x: number; y: number }): NodeSpec {
  return { ...spec, attrs: { ...spec.attrs, x: spec.attrs.x - origin.x, y: spec.attrs.y - origin.y } } as NodeSpec;
}

/** Layers a person can pick on the canvas: not the scrims, which follow their text, nor the washes, which follow their image. */
export function pickable(layer: SceneLayer) {
  return !(layer.type === "shape" && (layer.scrimFor || washedImage(layer) !== null));
}

/**
 * The graphic, editable: click to select, drag to move, pull the handles to
 * resize, double-click text to type. Each gesture becomes one change when it
 * ends, so one undo takes back one move.
 */
export function EditCanvas({
  prepared,
  images,
  selected,
  editable,
  label,
  onSelect,
  onGeometry,
  onEditText,
}: {
  prepared: PreparedScene;
  images: SceneImages;
  selected: string | null;
  editable: boolean;
  label: string;
  onSelect: (id: string | null) => void;
  onGeometry: (id: string, geometry: Geometry) => void;
  /** Double-click on a text layer: where to put the in-place editor, in screen pixels. */
  onEditText: (id: string, box: Geometry & { fontSize: number; fontFamily: string }) => void;
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const scale = width / prepared.width;
  const groups = useRef(new Map<string, Konva.Group>());
  const transformer = useRef<Konva.Transformer>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const node = selected ? groups.current.get(selected) : undefined;
    transformer.current?.nodes(node && editable ? [node] : []);
    transformer.current?.getLayer()?.batchDraw();
  }, [selected, editable, prepared]);

  const specs = nodeSpecs(prepared, images);
  const layers = new Map(prepared.scene.layers.map((layer) => [layer.id, layer]));

  const commit = (id: string, node: Konva.Group) => {
    const layer = layers.get(id);
    if (!layer) return;
    const boxWidth = layer.width * prepared.width * node.scaleX();
    const boxHeight = layer.height * prepared.height * node.scaleY();
    node.scale({ x: 1, y: 1 });
    onGeometry(id, {
      x: node.x() / prepared.width,
      y: node.y() / prepared.height,
      width: boxWidth / prepared.width,
      height: boxHeight / prepared.height,
    });
    setTick((value) => value + 1);
  };

  // Drawn in scene order: the canvas first, then each layer, with each pickable
  // one as a group at its box holding a clear hit area and whatever it draws
  // (a photo still loading draws nothing but can still be picked).
  const byId = new Map(specs.map((spec) => [spec.id, spec]));
  const canvas = byId.get(CANVAS_ID);
  const children = [
    ...(canvas ? [<SpecNode key={CANVAS_ID} spec={canvas} />] : []),
    ...prepared.scene.layers.map((layer) => {
      const spec = byId.get(layer.id);
      if (!pickable(layer)) return spec ? <SpecNode key={spec.id} spec={spec} /> : null;
      return layerGroup(layer, spec ? [spec] : []);
    }),
  ];

  function layerGroup(layer: SceneLayer, specsInLayer: NodeSpec[]) {
    const origin = { x: layer.x * prepared.width, y: layer.y * prepared.height };
    return (
      <Group
        key={layer.id}
        ref={(node) => {
          if (node) groups.current.set(layer.id, node);
          else groups.current.delete(layer.id);
        }}
        x={origin.x}
        y={origin.y}
        draggable={editable}
        onMouseDown={() => onSelect(layer.id)}
        onTap={() => onSelect(layer.id)}
        onDragStart={() => onSelect(layer.id)}
        onDragEnd={(event) => commit(layer.id, event.currentTarget as Konva.Group)}
        onTransformEnd={(event) => commit(layer.id, event.currentTarget as Konva.Group)}
        onDblClick={() => layer.type === "text" && editable && startTextEdit(layer)}
        onDblTap={() => layer.type === "text" && editable && startTextEdit(layer)}
      >
        <Rect width={layer.width * prepared.width} height={layer.height * prepared.height} fill="transparent" />
        {specsInLayer.map((spec) => (
          <SpecNode key={spec.id} spec={relative(spec, origin)} />
        ))}
      </Group>
    );
  }

  function startTextEdit(layer: SceneLayer) {
    if (layer.type !== "text") return;
    const fit = prepared.text[layer.id];
    onEditText(layer.id, {
      x: layer.x * prepared.width * scale,
      y: layer.y * prepared.height * scale,
      width: layer.width * prepared.width * scale,
      height: layer.height * prepared.height * scale,
      fontSize: (fit?.size ?? layer.style.size * prepared.width) * scale,
      fontFamily: fontStack(layer.style.font, layer.text, prepared.scene.language),
    });
  }

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      data-testid="design-canvas"
      data-ratio={prepared.scene.ratio}
      data-truncated={prepared.truncated.join(",")}
      data-fit={JSON.stringify(fitSummary(prepared))}
      className="relative w-full touch-none select-none"
      style={{ aspectRatio: `${prepared.width} / ${prepared.height}` }}
    >
      {width > 0 && (
        <Stage
          width={width}
          height={(width * prepared.height) / prepared.width}
          scaleX={scale}
          scaleY={scale}
          onMouseDown={(event) => {
            // A click on the background clears the selection.
            if (event.target === event.target.getStage() || event.target.id() === CANVAS_ID) onSelect(null);
          }}
        >
          <Layer>
            {children}
            <Transformer
              ref={transformer}
              rotateEnabled={false}
              keepRatio={false}
              flipEnabled={false}
              ignoreStroke
              boundBoxFunc={(previous, next) => (next.width < 8 || next.height < 8 ? previous : next)}
            />
          </Layer>
        </Stage>
      )}
    </div>
  );
}
