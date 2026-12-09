/**
 * Product cutouts: a photo of a product on a plain background (a studio or
 * catalogue shot) with that background removed, so a design can stand the
 * product on the brand's own colours instead of a white box.
 *
 * Deterministic, no AI: the outer ring of the image must be one plain colour
 * (light or not) that the subject barely touches. The background is then
 * flood-filled in from the edges, the one subject left is kept, its edge is
 * softened by a pixel or two and the picture is trimmed to it with a small
 * margin. Anything that does not look like that (a lifestyle photo, a busy or
 * unevenly dark edge, a page of words, a product that melts into its
 * background) gets no cutout, which is always safe: the photo is drawn as it is.
 */

/** Pixels as sharp hands them over: RGBA, row by row. */
export interface Rgba {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface Cutout extends Rgba {
  /** Where the trimmed picture sits in the image it was cut from, in that image's pixels. */
  box: { x: number; y: number; width: number; height: number };
}

/** Why an image got no cutout, for logs and tests. */
export type NoCutout = "tooSmall" | "busyBorder" | "touchesBorder" | "noSubject" | "subjectTooLarge" | "scattered" | "blends";

/** The longest side the cutout is worked out at (and stored at): plenty for a 1080-pixel post. */
export const CUTOUT_MAX_SIDE = 2048;

/** The share of the outer ring (on each side) that is read as the background. */
const RING = 0.03;
/** How close (ΔE) a ring pixel must be to the background colour to count as background. */
const RING_CLOSE = 10;
/** The share of the ring that must be background: the subject may touch the rest. */
const RING_PLAIN = 0.88;
/** The most a ring's typical pixel may stray from its colour (ΔE): above it the edge is textured, not plain. */
const RING_NOISE = 4;
/** The subject's share of the picture: below it there is nothing to cut out, above it nothing to remove. */
const MIN_SUBJECT = 0.05;
const MAX_SUBJECT = 0.9;
/** The kept subject's share of everything that is not background: below it the picture is scattered (words, several things). */
const ONE_SUBJECT = 0.8;
/** Specks smaller than this share of the picture are dust, not subjects. */
const SPECK = 0.0005;
/** The most the fill may take that is not plain backdrop (a shadow, a light product), against the subject kept. */
const BLENDS = 0.5;
/** How much darker than the backdrop (times the fill's tolerance) a pixel of its own colour may be and still be its shadow. */
const SHADOW = 2;
/** Space left around the trimmed subject, as a share of its longer side. */
const MARGIN = 0.03;

// sRGB to CIE L*a*b* (D65), through a table for the gamma curve.
const LINEAR = Float64Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

function lab(r: number, g: number, b: number): [number, number, number] {
  const R = LINEAR[r]!;
  const G = LINEAR[g]!;
  const B = LINEAR[b]!;
  const x = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const y = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** Every pixel's L*a*b*, three floats a pixel. */
function toLab(image: Rgba): Float32Array {
  const { data, width, height } = image;
  const out = new Float32Array(width * height * 3);
  for (let i = 0, p = 0; i < width * height; i += 1, p += 4) {
    const [L, A, B] = lab(data[p]!, data[p + 1]!, data[p + 2]!);
    out[i * 3] = L;
    out[i * 3 + 1] = A;
    out[i * 3 + 2] = B;
  }
  return out;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};
const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;

/**
 * The background removed from a product shot, or why there is none. Pure (no
 * image library), so it is tested on pixels made in the test.
 */
export function findCutout(image: Rgba): Cutout | NoCutout {
  const { data, width, height } = image;
  if (width < 32 || height < 32) return "tooSmall";
  const count = width * height;
  const labs = toLab(image);
  const alpha = (i: number) => data[i * 4 + 3]!;
  // A pixel that is already see-through is background whatever its colour.
  const clear = (i: number) => alpha(i) < 24;

  // The outer ring: its typical colour is the background's.
  const ring = Math.max(2, Math.round(Math.min(width, height) * RING));
  const ringIndex: number[] = [];
  const step = Math.max(1, Math.floor((2 * (width + height) * ring) / 20_000));
  for (let y = 0; y < height; y += 1) {
    const edgeRow = y < ring || y >= height - ring;
    for (let x = 0; x < width; x += edgeRow ? step : 1) {
      if (!edgeRow && x >= ring && x < width - ring) x = width - ring;
      ringIndex.push(y * width + x);
    }
  }
  const opaqueRing = ringIndex.filter((i) => !clear(i));
  const transparentEdge = opaqueRing.length < ringIndex.length * (1 - RING_PLAIN);
  let bg: [number, number, number] = [100, 0, 0];
  let tolerance = 8;
  // How far the backdrop's own pixels stray from its colour (ΔE): removed pixels beyond it were something.
  let grain = Infinity;
  if (!transparentEdge) {
    bg = [
      median(opaqueRing.map((i) => labs[i * 3]!)),
      median(opaqueRing.map((i) => labs[i * 3 + 1]!)),
      median(opaqueRing.map((i) => labs[i * 3 + 2]!)),
    ];
    const distances = ringIndex
      .map((i) => (clear(i) ? 0 : Math.hypot(labs[i * 3]! - bg[0], labs[i * 3 + 1]! - bg[1], labs[i * 3 + 2]! - bg[2])))
      .sort((a, b) => a - b);
    const plain = distances.filter((d) => d < RING_CLOSE).length / distances.length;
    if (quantile(distances, 0.5) > RING_NOISE) return "busyBorder";
    if (plain < RING_PLAIN) return quantile(distances, 0.75) > RING_CLOSE * 2 ? "busyBorder" : "touchesBorder";
    // The fill reaches as far as the background's own grain, never far into the subject.
    const plainDistances = distances.slice(0, Math.ceil(distances.length * plain));
    tolerance = Math.min(16, Math.max(6, quantile(plainDistances, 0.95) * 2 + 4));
    // A low floor: a product only a shade off its backdrop (a white tube on white) must still count as faint, or only its print is cut out.
    grain = Math.max(0.75, quantile(plainDistances, 0.99) + 0.5);
  }
  const isBackground = (i: number) => {
    if (clear(i)) return true;
    if (transparentEdge) return false;
    const dL = bg[0] - labs[i * 3]!;
    const dC = Math.hypot(labs[i * 3 + 1]! - bg[1], labs[i * 3 + 2]! - bg[2]);
    if (Math.hypot(dL, dC) < tolerance) return true;
    // A soft shadow on the backdrop: the backdrop's own colour, a little darker. It goes with the
    // backdrop rather than standing under the product as a grey smear.
    return dL > 0 && dL < tolerance * SHADOW && dC < tolerance / 2;
  };

  // Flood the background in from every edge pixel.
  const background = new Uint8Array(count);
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;
  const seed = (i: number) => {
    if (background[i] || !isBackground(i)) return;
    background[i] = 1;
    queue[tail++] = i;
  };
  for (let x = 0; x < width; x += 1) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % width;
    if (x > 0) seed(i - 1);
    if (x < width - 1) seed(i + 1);
    if (i >= width) seed(i - width);
    if (i < count - width) seed(i + width);
  }

  // What the fill took that was not plain backdrop: a shadow, or a light product melting into it.
  let faint = 0;
  for (let i = 0; i < count; i += 1) {
    if (background[i] && !clear(i) && Math.hypot(labs[i * 3]! - bg[0], labs[i * 3 + 1]! - bg[1], labs[i * 3 + 2]! - bg[2]) > grain) faint += 1;
  }

  // The subject is what is left; only its largest connected piece is kept.
  const label = new Int32Array(count);
  let best = 0;
  let bestSize = 0;
  let foreground = 0;
  let next = 0;
  for (let start = 0; start < count; start += 1) {
    if (background[start] || label[start]) continue;
    next += 1;
    label[start] = next;
    head = 0;
    tail = 0;
    queue[tail++] = start;
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % width;
      const y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const j = ny * width + nx;
          if (background[j] || label[j]) continue;
          label[j] = next;
          queue[tail++] = j;
        }
      }
    }
    if (tail >= count * SPECK) foreground += tail;
    if (tail > bestSize) {
      bestSize = tail;
      best = next;
    }
  }
  if (bestSize < count * MIN_SUBJECT) return "noSubject";
  if (bestSize > count * MAX_SUBJECT) return "subjectTooLarge";
  if (bestSize < foreground * ONE_SUBJECT) return "scattered";
  // Much of the picture went with the backdrop though it was not backdrop: what is left may be only
  // a part of the product (the dark band of a white tube), so there is no cutout rather than a wrong one.
  if (faint > bestSize * BLENDS) return "blends";

  // Its edge pulled in by a pixel, then softened across about two.
  const solid = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    if (label[i] !== best) continue;
    const x = i % width;
    const inner =
      x > 0 && x < width - 1 && i >= width && i < count - width &&
      label[i - 1] === best && label[i + 1] === best && label[i - width] === best && label[i + width] === best;
    solid[i] = inner ? 1 : 0;
  }
  const soft = new Uint8Array(count);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          sum += solid[ny * width + nx]!;
          n += 1;
        }
      }
      const i = y * width + x;
      // Never more opaque than the picture was.
      const a = Math.min(alpha(i), Math.round((255 * sum) / n));
      soft[i] = a;
      if (a > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return "noSubject";

  const margin = Math.max(2, Math.round(Math.max(maxX - minX + 1, maxY - minY + 1) * MARGIN));
  const x0 = Math.max(0, minX - margin);
  const y0 = Math.max(0, minY - margin);
  const x1 = Math.min(width - 1, maxX + margin);
  const y1 = Math.min(height - 1, maxY + margin);
  const outWidth = x1 - x0 + 1;
  const outHeight = y1 - y0 + 1;
  const out = new Uint8Array(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const from = (y + y0) * width + (x + x0);
      const to = (y * outWidth + x) * 4;
      const a = soft[from]!;
      // Fully clear pixels carry no colour, so nothing of the old background can show through a resample.
      if (a === 0) continue;
      out[to] = data[from * 4]!;
      out[to + 1] = data[from * 4 + 1]!;
      out[to + 2] = data[from * 4 + 2]!;
      out[to + 3] = a;
    }
  }
  return { data: out, width: outWidth, height: outHeight, box: { x: x0, y: y0, width: outWidth, height: outHeight } };
}

export interface CutoutPng {
  png: Uint8Array;
  width: number;
  height: number;
  /** The plain backdrop the product was shot on (the outer ring's typical colour), as #rrggbb. */
  backdrop: string;
}

/** The typical colour of an image's outer ring (its opaque pixels), as #rrggbb. */
export function ringColor(image: Rgba): string {
  const { data, width, height } = image;
  const ring = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const channels: [number[], number[], number[]] = [[], [], []];
  const step = Math.max(1, Math.floor((2 * (width + height) * ring) / 20_000));
  for (let y = 0; y < height; y += 1) {
    const edgeRow = y < ring || y >= height - ring;
    for (let x = 0; x < width; x += edgeRow ? step : 1) {
      if (!edgeRow && x >= ring && x < width - ring) x = width - ring;
      const i = (y * width + x) * 4;
      if (data[i + 3]! < 24) continue;
      channels[0].push(data[i]!);
      channels[1].push(data[i + 1]!);
      channels[2].push(data[i + 2]!);
    }
  }
  const mid = (values: number[]) => (values.length ? values.sort((a, b) => a - b)[Math.floor(values.length / 2)]! : 255);
  return `#${channels.map((values) => mid(values).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The cutout of an image file (PNG, JPEG or WebP) as a PNG with alpha, or
 * null when the image is not a product shot on a plain background. sharp is
 * loaded only here, so a server where it cannot load still reads images.
 */
export async function cutoutPng(bytes: Uint8Array): Promise<CutoutPng | null> {
  const { default: sharp } = await import("sharp");
  const decoded = await sharp(bytes, { limitInputPixels: 50_000_000 })
    // Turned the way the camera held it, in plain sRGB, at most CUTOUT_MAX_SIDE on its longer side.
    .rotate()
    .resize({ width: CUTOUT_MAX_SIDE, height: CUTOUT_MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (decoded.info.channels !== 4) return null;
  const image = { data: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength), width: decoded.info.width, height: decoded.info.height };
  const found = findCutout(image);
  if (typeof found === "string") return null;
  const png = await sharp(found.data, { raw: { width: found.width, height: found.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
  return { png: new Uint8Array(png.buffer, png.byteOffset, png.byteLength), width: found.width, height: found.height, backdrop: ringColor(image) };
}
