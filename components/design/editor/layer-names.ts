import type { Layer } from "@/lib/design/scene";

/**
 * What the editor's layer list calls each layer. Layers with a slot (the
 * headline, the photo...) are named by it. The rest are named by what they
 * are: templates, the composed layouts (lib/design/layout/engine.ts) and the
 * art direction each spell their backdrops and panels their own way, so every
 * spelling maps to one name a person recognises.
 */
export type LayerNameKey =
  | "headline"
  | "subhead"
  | "body"
  | "cta"
  | "badge"
  | "photo"
  | "logo"
  | "shape"
  | "quote"
  | "background"
  | "panel"
  | "rule"
  | "badgeShape"
  | "button"
  | "photoFrame"
  | "pageShape"
  | "motif"
  | "logoPlate";

const BY_ID: Record<string, LayerNameKey> = {
  background: "background",
  field: "background",
  "art-background": "background",
  panel: "panel",
  card: "panel",
  rule: "rule",
  "badge-shape": "badgeShape",
  sticker: "badgeShape",
  "badge-echo": "badge",
  "cta-button": "button",
  "quote-mark": "quote",
  // The white polaroid border, the ticket's stub: what the photo sits in.
  "photo-frame": "photoFrame",
  "logo-plate": "logoPlate",
};

/**
 * Families of layers a composition draws several of, named by their prefix:
 * the shapes that paint the page (`page-*`) and the repeated decoration
 * (`motif-*`, and the art director's own touches, `art-extra-*`).
 */
const BY_PREFIX: [prefix: string, name: LayerNameKey][] = [
  ["page-", "pageShape"],
  ["motif-", "motif"],
  ["art-extra-", "motif"],
];

export function layerNameKey(layer: Layer): LayerNameKey {
  if (layer.slot) return layer.slot;
  const named = BY_ID[layer.id] ?? BY_PREFIX.find(([prefix]) => layer.id.startsWith(prefix))?.[1];
  if (named) return named;
  if (layer.type === "image") return "photo";
  if (layer.type === "logo") return "logo";
  return "shape";
}

const byId = new Intl.Collator("en", { numeric: true }).compare;

/**
 * A name for every layer, by id. Where several layers share a name (three
 * motif shapes, two page shapes) each is numbered, so the list never shows two
 * rows a person cannot tell apart. Numbers follow the ids ("motif-2" before
 * "motif-10"), not the stack, so moving a layer up does not rename it.
 */
export function layerLabels(
  layers: Layer[],
  name: (key: LayerNameKey) => string,
  numbered: (name: string, number: number) => string,
): Map<string, string> {
  const ids = [...new Set(layers.map((layer) => layer.id))].sort(byId);
  const kinds = new Map(layers.map((layer) => [layer.id, layerNameKey(layer)]));
  const keys = ids.map((id) => [id, kinds.get(id)!] as const);
  const total = new Map<LayerNameKey, number>();
  for (const [, key] of keys) total.set(key, (total.get(key) ?? 0) + 1);
  const seen = new Map<LayerNameKey, number>();
  const labels = new Map<string, string>();
  for (const [id, key] of keys) {
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    labels.set(id, (total.get(key) ?? 0) > 1 ? numbered(name(key), count) : name(key));
  }
  return labels;
}
