import Konva from "konva";
import type { NodeSpec } from "@/lib/design/render";

/**
 * A Konva node for a spec; the editor's view draws the same specs through
 * react-konva (see `SpecNode`). Shared by the browser's export and the
 * server's drawing (lib/design/server/render.ts), so both draw alike.
 */
export function konvaNode(spec: NodeSpec): Konva.Shape {
  switch (spec.kind) {
    case "rect":
      return new Konva.Rect({ id: spec.id, ...spec.attrs });
    case "ellipse":
      return new Konva.Ellipse({ id: spec.id, ...spec.attrs });
    case "star":
      return new Konva.Star({ id: spec.id, ...spec.attrs });
    case "ring":
      return new Konva.Ring({ id: spec.id, ...spec.attrs });
    case "blob":
      return new Konva.Line({ id: spec.id, ...spec.attrs });
    case "pattern":
    case "clipped":
      return new Konva.Shape({ id: spec.id, ...spec.attrs });
    case "image":
      return new Konva.Image({ id: spec.id, ...spec.attrs });
    case "text":
      return new Konva.Text({ id: spec.id, ...spec.attrs });
  }
}
