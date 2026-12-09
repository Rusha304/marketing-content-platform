import { IMAGE_SIZES } from "@/lib/channels/specs";
import type { Composition, PhotoPlacement, PhotoShape, TextAnchor } from "@/lib/design/layout/schema";
import type { Ratio } from "@/lib/design/scene";

/**
 * How a canvas is divided between the photo and the words, for each photo
 * placement and each shape of canvas. Everything here is in the layout's
 * base pixels (half the export size), so circles stay round, margins are the
 * same on every side, and a wide banner and a tall story are each composed
 * for their shape rather than stretched.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Orientation = "wide" | "square" | "portrait" | "tall";

/** The canvas in base pixels, with its margins and the part words may use. */
export interface Metrics {
  ratio: Ratio;
  W: number;
  H: number;
  /** The shorter side: sizes that should look the same on every canvas are shares of it. */
  S: number;
  orient: Orientation;
  /** The margin from the left and right edges; at least 5% of the width. */
  mx: number;
  /** The margin from the top and bottom edges; at least 5% of the height. */
  my: number;
  /** Where words may go: inside the margins, and in a story inside the band its controls leave free (10% to 90%). */
  safe: Rect;
  /** The space between the photo and the words. */
  gap: number;
}

export function metrics(ratio: Ratio): Metrics {
  const W = IMAGE_SIZES[ratio].width / 2;
  const H = IMAGE_SIZES[ratio].height / 2;
  const S = Math.min(W, H);
  const orient: Orientation = ratio === "1.91:1" ? "wide" : ratio === "1:1" ? "square" : ratio === "4:5" ? "portrait" : "tall";
  // One margin in pixels all round where the canvas allows, never under 5% of a side.
  const margin = Math.max(0.065 * S, 0.05 * W);
  const mx = margin;
  const my = Math.max(margin, 0.05 * H);
  const top = orient === "tall" ? 0.1 * H : my;
  return {
    ratio,
    W,
    H,
    S,
    orient,
    mx,
    my,
    safe: { x: mx, y: top, w: W - 2 * mx, h: H - 2 * top },
    gap: 0.06 * S,
  };
}

export const right = (r: Rect) => r.x + r.w;
export const bottom = (r: Rect) => r.y + r.h;
export const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w: Math.max(0, w), h: Math.max(0, h) });

export function intersects(a: Rect, b: Rect, slack = 0.01): boolean {
  return Math.min(right(a), right(b)) - Math.max(a.x, b.x) > slack && Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > slack;
}

export function inside(outer: Rect, inner: Rect, slack = 0.01): boolean {
  return inner.x >= outer.x - slack && inner.y >= outer.y - slack && right(inner) <= right(outer) + slack && bottom(inner) <= bottom(outer) + slack;
}

export function inset(r: Rect, dx: number, dy = dx): Rect {
  return rect(r.x + dx, r.y + dy, r.w - 2 * dx, r.h - 2 * dy);
}

/** The vertical and horizontal parts of a 3×3 anchor. */
export function anchorParts(anchor: TextAnchor): { v: "top" | "middle" | "bottom"; h: "left" | "center" | "right" } {
  const v = anchor.startsWith("top") ? "top" : anchor.startsWith("bottom") ? "bottom" : "middle";
  const h = anchor.endsWith("left") ? "left" : anchor.endsWith("right") ? "right" : "center";
  return { v, h };
}

/** Shapes that run to the canvas edges when their placement allows; the rest sit inside the margins. */
export const BLEEDS = new Set<PhotoShape>(["rect", "slant"]);

/** Width over height that suits each frame when the layout leaves the choice to the shape. */
const NATURAL: Record<PhotoShape, number> = {
  rect: 0.8,
  rounded: 0.8,
  circle: 1,
  arch: 0.78,
  blob: 1,
  slant: 0.8,
  polaroid: 0.84,
  ticket: 1.35,
  pill: 0.62,
  cutout: 1,
};

/**
 * The thinnest a frame may be drawn, as width over height, where a column
 * beside the words would leave it a sliver: an arch or a pill that thin
 * shows a strip of the photo and cuts its subject off. A rounded frame is
 * held only when the column is very thin.
 */
const SLENDEREST: Partial<Record<PhotoShape, number>> = { arch: 0.62, pill: 0.62, rounded: 0.46 };

/** `box` shortened, about its middle, to the frame's slenderest proportions when it is thinner. */
function notTooThin(box: Rect, shape: PhotoShape): Rect {
  const least = SLENDEREST[shape];
  if (!least || box.h <= 0 || box.w / box.h >= least) return box;
  const h = box.w / least;
  return rect(box.x, box.y + (box.h - h) / 2, box.w, h);
}

export interface Regions {
  /** The photo's box, before its frame is fitted into it; null for a typographic poster. */
  photo: Rect | null;
  /** The canvas sides the photo runs to. */
  bleed: { left: boolean; right: boolean; top: boolean; bottom: boolean };
  /** Which side of the canvas the photo belongs to, so a slant cuts the side facing the words. */
  side: "left" | "right" | "top" | "bottom" | null;
  /** Where the block of words goes. */
  free: Rect;
  /** The words sit over the photo (a full-bleed photo). */
  overPhoto: boolean;
}

const lerp = (from: number, to: number, t: number) => from + (to - from) * Math.min(1, Math.max(0, t));

/** The narrowest column words get beside a photo: wide enough for a 24-character button at its smallest size and a readable headline. */
function minColumn(m: Metrics): number {
  return m.orient === "wide" ? 0.4 * m.W : 0.42 * m.W;
}

const NO_BLEED = { left: false, right: false, top: false, bottom: false };

/**
 * A box of the shape's natural proportions that fits `room`, `share` of it at
 * most along its tighter side, placed along `room` as `alignX` and `alignY`
 * ask (0 is the start, 1 the end).
 */
function natural(room: Rect, shape: PhotoShape, share: number, alignX: number, alignY: number): Rect {
  const aspect = NATURAL[shape];
  let w = room.w * share;
  let h = w / aspect;
  if (h > room.h * share) {
    h = room.h * share;
    w = h * aspect;
  }
  return rect(room.x + (room.w - w) * alignX, room.y + (room.h - h) * alignY, w, h);
}

/**
 * The photo's box and the space for words, for a placement on this canvas.
 * `scale` (0.3 to 1) sets how much room the photo takes; the words always
 * keep at least a readable column.
 */
export function regions(layout: Composition, m: Metrics, framed: boolean): Regions {
  const { placement, shape } = layout.photo;
  const t = (layout.photo.scale - 0.3) / 0.7;
  const { v, h } = anchorParts(layout.text.anchor);
  const { W, H, mx, my, safe, gap } = m;
  // A frame round the page keeps the photo inside it.
  const bleeds = BLEEDS.has(shape) && !framed;
  const edge = framed ? Math.max(mx, my) * 0.9 : 0;

  const result = (photo: Rect | null, side: Regions["side"], free: Rect, bleed = NO_BLEED, overPhoto = false): Regions => ({
    photo,
    bleed,
    side,
    free,
    overPhoto,
  });

  switch (placement as PhotoPlacement) {
    case "none":
      return result(null, null, safe);

    case "full": {
      if (bleeds) return result(rect(edge, edge, W - 2 * edge, H - 2 * edge), v === "top" ? "top" : "bottom", safe, framed ? NO_BLEED : { left: true, right: true, top: true, bottom: true }, true);
      // A framed photo fills the page and the words sit on a card over one edge of it
      // (the engine trims the frame to end under the card, so most of the photo shows).
      const pad = Math.max(mx, my) * lerp(1.6, 1, t);
      const photo = inset(rect(0, 0, W, H), pad, pad);
      if (m.orient === "wide" && h !== "center") {
        const half = safe.w * 0.52;
        return result(photo, h === "left" ? "right" : "left", rect(h === "left" ? safe.x : right(safe) - half, safe.y, half, safe.h), NO_BLEED, true);
      }
      const share = safe.h * (m.orient === "wide" ? 0.66 : 0.6);
      return result(photo, v === "top" ? "bottom" : "top", rect(safe.x, v === "top" ? safe.y : bottom(safe) - share, safe.w, share), NO_BLEED, true);
    }

    case "left":
    case "right": {
      const onLeft = placement === "left";
      if (m.orient === "tall") {
        // A story: the photo hugs its side in the upper part and the words run below it.
        const pw = lerp(0.6, 0.86, t) * W;
        const ph = lerp(0.36, 0.5, t) * H;
        const photo = bleeds
          ? rect(onLeft ? 0 : W - pw, 0, pw, ph)
          : rect(onLeft ? mx : W - mx - pw + mx, Math.max(my, edge), pw - mx, ph - Math.max(my, edge));
        const top = Math.max(safe.y, bottom(photo) + gap);
        return result(photo, onLeft ? "left" : "right", rect(safe.x, top, safe.w, bottom(safe) - top), bleeds ? { left: onLeft, right: !onLeft, top: true, bottom: false } : NO_BLEED);
      }
      const maxColumn = W - minColumn(m) - mx - gap;
      const pw = lerp(0.3 * W, maxColumn, t);
      let photo = bleeds ? rect(onLeft ? 0 : W - pw, 0, pw, H) : rect(onLeft ? Math.max(mx, edge) : W - pw, Math.max(my, edge), pw - Math.max(mx, edge), H - 2 * Math.max(my, edge));
      if (framed && bleeds) photo = rect(onLeft ? edge : W - pw, edge, pw - edge, H - 2 * edge);
      if (!bleeds && (shape === "circle" || shape === "blob" || shape === "polaroid" || shape === "ticket")) {
        // Frames with proportions of their own sit in the column rather than filling it.
        photo = natural(photo, shape, 1, 0.5, 0.5);
      } else if (!bleeds) {
        // A full-height column is a sliver on a square or upright canvas: an arch or pill sits in its middle instead.
        photo = notTooThin(photo, shape);
      }
      const freeX = onLeft ? right(photo) + gap : safe.x;
      const freeRight = onLeft ? right(safe) : photo.x - gap;
      return result(
        photo,
        onLeft ? "left" : "right",
        rect(freeX, safe.y, freeRight - freeX, safe.h),
        bleeds && !framed ? { left: onLeft, right: !onLeft, top: true, bottom: true } : NO_BLEED,
      );
    }

    case "top":
    case "bottom": {
      const onTop = placement === "top";
      const share = m.orient === "wide" ? lerp(0.3, 0.44, t) : m.orient === "tall" ? lerp(0.34, 0.52, t) : lerp(0.34, 0.54, t);
      const ph = share * H;
      let photo = bleeds
        ? rect(edge, onTop ? edge : H - ph, W - 2 * edge, ph - edge)
        : rect(mx, onTop ? my : H - ph, W - 2 * mx, ph - my);
      if (!bleeds && m.orient === "wide" && (shape === "circle" || shape === "blob" || shape === "arch" || shape === "polaroid" || shape === "pill")) {
        photo = natural(photo, shape, 1, h === "right" ? 0 : h === "left" ? 1 : 0.5, 0.5);
      }
      const top = onTop ? Math.max(safe.y, bottom(photo) + gap) : safe.y;
      const end = onTop ? bottom(safe) : Math.min(bottom(safe), photo.y - gap);
      return result(
        photo,
        onTop ? "top" : "bottom",
        rect(safe.x, top, safe.w, end - top),
        bleeds && !framed ? { left: true, right: true, top: onTop, bottom: !onTop } : NO_BLEED,
      );
    }

    case "inset": {
      if (m.orient === "wide") {
        // The framed photo sits on the side away from the words.
        const onRight = h === "left";
        const room = rect(onRight ? W - mx - (W - minColumn(m) - 2 * mx - gap) : mx, my, W - minColumn(m) - 2 * mx - gap, H - 2 * my);
        const photo = natural(room, shape === "rect" || shape === "slant" || shape === "rounded" ? "ticket" : shape, lerp(0.62, 1, t), onRight ? 1 : 0, 0.5);
        const freeX = onRight ? safe.x : right(photo) + gap;
        const freeRight = onRight ? photo.x - gap : right(safe);
        return result(photo, onRight ? "right" : "left", rect(freeX, safe.y, freeRight - freeX, safe.h));
      }
      // Above the words, or below them when they sit at the top.
      const below = v === "top";
      const share = m.orient === "tall" ? lerp(0.28, 0.42, t) : lerp(0.3, 0.48, t);
      const room = rect(mx * 1.4, below ? H - my * 1.4 - share * H : my * 1.4, W - 2.8 * mx, share * H);
      const photo = natural(room, shape === "rect" || shape === "slant" ? "rounded" : shape, 1, h === "left" ? 0 : h === "right" ? 1 : 0.5, below ? 1 : 0);
      const top = below ? safe.y : Math.max(safe.y, bottom(photo) + gap);
      const end = below ? Math.min(bottom(safe), photo.y - gap) : bottom(safe);
      return result(photo, below ? "bottom" : "top", rect(safe.x, top, safe.w, end - top));
    }

    case "corner": {
      // The photo takes the corner away from the words.
      const photoTop = v !== "top";
      const onLeft = h === "right";
      const d = lerp(0.38, 0.56, t) * m.S;
      const aspect = NATURAL[shape];
      const pw = aspect >= 1 ? d : d * Math.max(aspect, 0.8);
      const ph = aspect >= 1 ? d / aspect : d;
      const x = bleeds ? (onLeft ? 0 : W - pw) : onLeft ? mx : W - mx - pw;
      const y = bleeds ? (photoTop ? 0 : H - ph) : photoTop ? (m.orient === "tall" ? 0.1 * H : my) : H - (m.orient === "tall" ? 0.1 * H : my) - ph;
      const photo = rect(x, y, pw, ph);
      // The words take the rows the photo leaves, or the columns on a banner or beside a middle anchor.
      // (Columns only when they leave a readable column; otherwise rows.)
      const freeX = onLeft ? Math.max(safe.x, right(photo) + gap) : safe.x;
      const freeRight = onLeft ? right(safe) : Math.min(right(safe), photo.x - gap);
      const columns = rect(freeX, safe.y, freeRight - freeX, safe.h);
      const top = photoTop ? Math.max(safe.y, bottom(photo) + gap) : safe.y;
      const end = photoTop ? bottom(safe) : Math.min(bottom(safe), photo.y - gap);
      const rows = rect(safe.x, top, safe.w, end - top);
      // Rows give the words the full measure; a narrow column beside a corner photo only crams them.
      const byColumns = (m.orient === "wide" || v === "middle") && columns.w >= Math.max(minColumn(m), 0.5 * m.W) && (m.orient === "wide" || rows.h < 0.3 * m.H);
      const free = byColumns ? columns : rows;
      return result(
        photo,
        photoTop ? "top" : "bottom",
        free,
        bleeds ? { left: onLeft, right: !onLeft, top: photoTop, bottom: !photoTop } : NO_BLEED,
      );
    }

    case "band": {
      if (m.orient === "wide") {
        // On a banner the band stands upright, beside the words.
        const pw = lerp(0.18, 0.3, t) * W;
        const onRight = h !== "right";
        const x = onRight ? W - mx * 2.5 - pw : mx * 2.5;
        const photo = bleeds ? rect(x, edge, pw, H - 2 * edge) : rect(x, my, pw, H - 2 * my);
        const freeX = onRight ? safe.x : right(photo) + gap;
        const freeRight = onRight ? photo.x - gap : right(safe);
        return result(photo, onRight ? "right" : "left", rect(freeX, safe.y, freeRight - freeX, safe.h), bleeds && !framed ? { left: false, right: false, top: true, bottom: true } : NO_BLEED);
      }
      const ph = (m.orient === "tall" ? lerp(0.18, 0.28, t) : lerp(0.2, 0.34, t)) * H;
      const low = v === "top";
      const reserve = m.orient === "tall" ? 0.1 * H : my * 2.6;
      const y = low ? H - reserve - ph : reserve;
      const photo = bleeds ? rect(edge, y, W - 2 * edge, ph) : rect(mx, y, W - 2 * mx, ph);
      const top = low ? safe.y : Math.max(safe.y, bottom(photo) + gap);
      const end = low ? Math.min(bottom(safe), photo.y - gap) : bottom(safe);
      return result(photo, low ? "bottom" : "top", rect(safe.x, top, safe.w, end - top), bleeds && !framed ? { left: true, right: true, top: false, bottom: false } : NO_BLEED);
    }
  }
}
