import type { Clip } from "@/lib/design/scene";

/**
 * The outlines a photo or shape can be cut to (see `Clip` in scene.ts), as
 * closed polygons in the box's own pixels. Curves are sampled finely enough
 * that no corner shows at export size. Pure, so the editor, the export and
 * the tests all trace the same outline.
 */

type Point = [number, number];

const TAU = Math.PI * 2;
const CURVE_STEPS = 48;

/** A small seeded generator (mulberry32), so a seed always gives the same outline. */
function seeded(seed: number): () => number {
  let state = Math.floor(seed) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function ellipse(width: number, height: number): Point[] {
  return Array.from({ length: 96 }, (_, i) => {
    const angle = (i / 96) * TAU;
    return [width / 2 + (Math.cos(angle) * width) / 2, height / 2 + (Math.sin(angle) * height) / 2];
  });
}

/** An arch with its round end at the top: a half circle as wide as the box over a rectangle. */
function archUp(width: number, height: number): Point[] {
  const radius = Math.min(width / 2, height);
  const points: Point[] = [[0, height], [0, radius]];
  for (let i = 0; i <= CURVE_STEPS; i += 1) {
    const angle = Math.PI + (i / CURVE_STEPS) * Math.PI;
    points.push([width / 2 + Math.cos(angle) * (width / 2), radius + Math.sin(angle) * radius]);
  }
  points.push([width, radius], [width, height]);
  return points;
}

/** A half ring standing on the bottom edge, like a rainbow. */
function arcUp(width: number, height: number, depth: number): Point[] {
  const outer = Math.min(width / 2, height);
  const inner = outer * (1 - clamp(depth, 0.05, 0.95));
  const cx = width / 2;
  const points: Point[] = [];
  for (let i = 0; i <= CURVE_STEPS; i += 1) {
    const angle = Math.PI + (i / CURVE_STEPS) * Math.PI;
    points.push([cx + Math.cos(angle) * outer, height + Math.sin(angle) * outer]);
  }
  for (let i = CURVE_STEPS; i >= 0; i -= 1) {
    const angle = Math.PI + (i / CURVE_STEPS) * Math.PI;
    points.push([cx + Math.cos(angle) * inner, height + Math.sin(angle) * inner]);
  }
  return points;
}

/** A wavy ribbon running across the box, `depth` of its height thick. */
function waveAcross(width: number, height: number, depth: number, seed: number): Point[] {
  const thickness = height * clamp(depth, 0.15, 0.9);
  const amplitude = (height - thickness) / 2;
  // About one crest per box height, at least one and a half.
  const waves = Math.max(1.5, Math.round((width / Math.max(height, 1)) * 1.2 * 2) / 2);
  const phase = seeded(seed || 1)() * TAU;
  const steps = Math.max(CURVE_STEPS, Math.ceil(waves * 24));
  const top: Point[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const x = (i / steps) * width;
    top.push([x, amplitude + amplitude * Math.sin(phase + (x / width) * waves * TAU)]);
  }
  const bottom = top.map(([x, y]): Point => [x, y + thickness]).reverse();
  return [...top, ...bottom];
}

/** A four-pointed star whose sides curve in. */
function sparkle(width: number, height: number): Point[] {
  const cx = width / 2;
  const cy = height / 2;
  const tips: Point[] = [
    [cx, 0],
    [width, cy],
    [cx, height],
    [0, cy],
  ];
  const points: Point[] = [];
  for (let side = 0; side < 4; side += 1) {
    const from = tips[side]!;
    const to = tips[(side + 1) % 4]!;
    // The control point sits a little out from the centre, towards the corner between the two tips.
    const corner: Point = [from[0] + to[0] - cx, from[1] + to[1] - cy];
    const control: Point = [cx + (corner[0] - cx) * 0.14, cy + (corner[1] - cy) * 0.14];
    for (let i = 0; i < 16; i += 1) {
      const t = i / 16;
      const u = 1 - t;
      points.push([u * u * from[0] + 2 * u * t * control[0] + t * t * to[0], u * u * from[1] + 2 * u * t * control[1] + t * t * to[1]]);
    }
  }
  return points;
}

/** A rectangle with half-round notches in the middle of its left and right sides. */
function ticketAcross(width: number, height: number, depth: number): Point[] {
  const radius = Math.min(width, height) * clamp(depth, 0.03, 0.3);
  const cy = height / 2;
  const points: Point[] = [[0, 0], [width, 0], [width, cy - radius]];
  for (let i = 0; i <= 24; i += 1) {
    const angle = -Math.PI / 2 - (i / 24) * Math.PI;
    points.push([width + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  points.push([width, height], [0, height], [0, cy + radius]);
  for (let i = 0; i <= 24; i += 1) {
    const angle = Math.PI / 2 - (i / 24) * Math.PI;
    points.push([Math.cos(angle) * radius, cy - Math.sin(angle) * radius]);
  }
  return points;
}

/** A rectangle whose `side` edge is cut on a diagonal, `depth` of the box deep. */
function slant(width: number, height: number, side: NonNullable<Clip["side"]>, depth: number): Point[] {
  const d = clamp(depth, 0.02, 0.6);
  switch (side) {
    case "right":
      return [[0, 0], [width, 0], [width * (1 - d), height], [0, height]];
    case "left":
      return [[width * d, 0], [width, 0], [width, height], [0, height]];
    case "bottom":
      return [[0, 0], [width, 0], [width, height * (1 - d)], [0, height]];
    case "top":
      return [[0, height * d], [width, 0], [width, height], [0, height]];
  }
}

/**
 * A smooth closed curve through `points` (centripetal-free Catmull-Rom with
 * the blob's tension), sampled into a polygon.
 */
function smoothClosed(points: Point[], tension: number): Point[] {
  const out: Point[] = [];
  const n = points.length;
  const k = (1 - tension) / 2 + 0.25;
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % n]!;
    const p3 = points[(i + 2) % n]!;
    const c1: Point = [p1[0] + (p2[0] - p0[0]) * k * 0.5, p1[1] + (p2[1] - p0[1]) * k * 0.5];
    const c2: Point = [p2[0] - (p3[0] - p1[0]) * k * 0.5, p2[1] - (p3[1] - p1[1]) * k * 0.5];
    for (let s = 0; s < 12; s += 1) {
      const t = s / 12;
      const u = 1 - t;
      out.push([
        u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0],
        u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1],
      ]);
    }
  }
  return out;
}

/**
 * A blob that nearly fills its box: points round an ellipse at uneven angles
 * and distances, joined smoothly. Fuller than a decorative blob, since a
 * photo cut to it should still show most of the picture.
 */
function blob(width: number, height: number, seed: number): Point[] {
  const random = seeded(seed || 1);
  const count = 7;
  const step = TAU / count;
  const start = random() * step;
  const points: Point[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = start + i * step + (random() - 0.5) * step * 0.4;
    const reach = 0.86 + random() * 0.12;
    points.push([width / 2 + (Math.cos(angle) * reach * width) / 2, height / 2 + (Math.sin(angle) * reach * height) / 2]);
  }
  return smoothClosed(points, 0.45).map(([x, y]): Point => [clamp(x, 0, width), clamp(y, 0, height)]);
}

/**
 * The outline drawn in a box `width` by `height`, facing its side. Shapes
 * that face a side are drawn facing up (or across) in a box with the sides
 * swapped where needed, then turned into place, so each is written once.
 */
function outline(clip: Clip, width: number, height: number): Point[] {
  const depth = clip.depth;
  const side = clip.side;
  const transposed = side === "left" || side === "right";
  // Drawn in a box turned a quarter when the outline faces left or right.
  const w = transposed ? height : width;
  const h = transposed ? width : height;
  const place = (points: Point[], flip: boolean): Point[] =>
    points.map(([x, y]): Point => {
      const fy = flip ? h - y : y;
      return transposed ? [fy, x] : [x, fy];
    });
  switch (clip.kind) {
    case "ellipse":
      return ellipse(width, height);
    case "sparkle":
      return sparkle(width, height);
    case "blob":
      return blob(width, height, clip.seed ?? 1);
    case "slant":
      return slant(width, height, side ?? "right", depth ?? 0.18);
    case "arch":
      // Faces up by default: the round end at the top (or the left), flipped for bottom and right.
      return place(archUp(w, h), side === "bottom" || side === "right");
    case "arc":
      // Stands on the bottom by default (or the right), flipped for top and left.
      return place(arcUp(w, h, depth ?? 0.22), side === "top" || side === "left");
    case "wave":
      return place(waveAcross(w, h, depth ?? 0.4, clip.seed ?? 1), false);
    case "ticket":
      // Notched on the left and right by default; top or bottom notches the top and bottom.
      return side === "top" || side === "bottom"
        ? ticketAcross(height, width, depth ?? 0.09).map(([x, y]): Point => [y, x])
        : ticketAcross(width, height, depth ?? 0.09);
  }
}

/** The clip's outline as a flat x, y list in the box's own pixels. */
export function clipOutline(clip: Clip, width: number, height: number): number[] {
  if (!(width > 0) || !(height > 0)) return [];
  return outline(clip, width, height).flatMap(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
}
