import { describe, expect, it } from "vitest";
import { layerLabels, layerNameKey, type LayerNameKey } from "@/components/design/editor/layer-names";
import { ArtDirection } from "@/lib/design/art-schema";
import { DesignDoc, defaultDesign } from "@/lib/design/document";
import {
  moveLayer,
  reorderLayer,
  resetFrame,
  setLayerColor,
  setLayerHidden,
  setLayout,
  setPhoto,
  setTemplate,
  setText,
} from "@/lib/design/edits";
import { Composition } from "@/lib/design/layout/schema";
import type { Layer } from "@/lib/design/scene";
import en from "@/messages/en.json";
import ko from "@/messages/ko.json";

const PHOTO = "c3a9d7e1-5b2f-4e8a-8d6c-1f0e9b7a3c52";

const LAYOUT: Composition = Composition.parse({
  photo: { placement: "right", shape: "arch", scale: 0.6, tilt: 3 },
  background: "duo",
  text: { anchor: "bottom-left", align: "left", panel: "card", headline: "huge", scale: "bold" },
  motif: { kind: "rings", place: "top-left", intensity: 0.4 },
  badge: "stamp",
  cta: "arrow",
  seed: 42,
});
const OTHER: Composition = { ...LAYOUT, photo: { ...LAYOUT.photo, placement: "left", shape: "blob" }, seed: 7 };

/** A document as the art director stores it: a composed layout over its fallback template, with a person's edits. */
function composed(): DesignDoc {
  const doc: DesignDoc = {
    ...defaultDesign("split"),
    photo: PHOTO,
    layout: LAYOUT,
    art: ArtDirection.parse({ mode: "dark" }),
  };
  const typed = setText(doc, 0, "headline", "Ride into spring");
  return Object.freeze(moveLayer(typed, 0, "1:1", "panel", { x: 0.05, y: 0.55, width: 0.6, height: 0.4 }));
}

/** Stored and read back, as a save and a reload do. */
const roundTrip = (doc: DesignDoc) => DesignDoc.parse(JSON.parse(JSON.stringify(doc)));

describe("the AI's composed layout in the editor", () => {
  it("is stored with the document and read back unchanged", () => {
    const doc = composed();
    expect(roundTrip(doc)).toEqual(doc);
    expect(roundTrip(doc).layout).toEqual(LAYOUT);
  });

  it("goes when a person picks a template, even the one it stood in front of", () => {
    const doc = composed();
    for (const template of ["quote", "split"] as const) {
      const picked = setTemplate(doc, template);
      expect(picked).not.toHaveProperty("layout");
      expect(picked).toMatchObject({ template, frames: {}, photo: PHOTO, text: { "0:headline": "Ride into spring" } });
      expect(picked.art).toEqual(doc.art);
      expect(roundTrip(picked)).toEqual(picked);
    }
    // With no layout, picking the template already drawn changes nothing.
    const plain = setTemplate(doc, "split");
    expect(setTemplate(plain, "split")).toBe(plain);
  });

  it("comes back when picked again, without the template's frame edits", () => {
    const onTemplate = moveLayer(setTemplate(composed(), "quote"), 0, "4:5", "headline", { x: 0.1, y: 0.1, width: 0.5, height: 0.2 });
    const back = setLayout(onTemplate, LAYOUT);
    expect(back.layout).toEqual(LAYOUT);
    expect(back).toMatchObject({ template: "quote", frames: {}, photo: PHOTO, text: { "0:headline": "Ride into spring" } });
    expect(roundTrip(back)).toEqual(back);
  });

  it("is left alone when the same layout is picked, and replaced by a different one", () => {
    const doc = composed();
    expect(setLayout(doc, LAYOUT)).toBe(doc);
    expect(setLayout(doc, JSON.parse(JSON.stringify(LAYOUT)) as Composition)).toBe(doc);
    const other = setLayout(doc, OTHER);
    expect(other.layout).toEqual(OTHER);
    expect(other.frames).toEqual({});
  });

  it("refuses a layout that could not be stored", () => {
    const wrong = { ...LAYOUT, photo: { ...LAYOUT.photo, placement: "sideways" } } as unknown as Composition;
    expect(() => setLayout(composed(), wrong)).toThrow(RangeError);
    expect(() => setLayout(composed(), { ...LAYOUT, seed: 1.5 })).toThrow(RangeError);
  });

  it("is kept through every other edit a person makes", () => {
    const doc = composed();
    const edits = [
      moveLayer(doc, 0, "4:5", "photo-frame", { x: 0.5, y: 0.1, width: 0.4, height: 0.5 }),
      setLayerColor(doc, 0, "1:1", "page-0", "accent"),
      setLayerColor(doc, 0, "1:1", "panel", "white"),
      setLayerHidden(doc, 0, "1:1", "motif-2", true),
      setLayerHidden(setLayerHidden(doc, 0, "1:1", "motif-2", true), 0, "1:1", "motif-2", false),
      reorderLayer(doc, 0, "1:1", "panel", "front", ["page-0", "page-1", "photo", "photo-frame", "panel", "headline", "motif-0"]),
      setText(doc, 0, "cta", "Book a ride"),
      setText(doc, 0, "headline", null),
      setPhoto(doc, null),
      setPhoto(doc, undefined),
      resetFrame(doc, 0, "1:1"),
    ];
    for (const edited of edits) {
      expect(edited.layout).toEqual(LAYOUT);
      expect(roundTrip(edited)).toEqual(edited);
    }
    const reordered = edits[5]!.frames["0:1:1"]?.order;
    expect(reordered?.at(-1)).toBe("panel");
    expect(edits[3]!.frames["0:1:1"]?.layers["motif-2"]).toEqual({ hidden: true });
  });

  it("never changes the document it was given", () => {
    const doc = composed();
    const before = JSON.stringify(doc);
    setTemplate(doc, "quote");
    setLayout(setTemplate(doc, "quote"), OTHER);
    setLayout(doc, OTHER);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

const shape = (id: string, extra: Partial<Layer> = {}): Layer =>
  ({ id, type: "shape", x: 0, y: 0, width: 0.1, height: 0.1, style: { fill: "#000000" }, ...extra }) as Layer;

describe("naming the layers of a composed layout", () => {
  const layers: Layer[] = [
    shape("page-0"),
    shape("page-1"),
    shape("motif-10"),
    shape("motif-2"),
    shape("motif-0"),
    { id: "photo", type: "image", x: 0.5, y: 0, width: 0.5, height: 1, slot: "photo", style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } } as Layer,
    shape("photo-frame"),
    shape("panel"),
    shape("badge-shape"),
    shape("cta-button"),
    shape("art-extra-0"),
    shape("logo-plate"),
    { id: "headline", type: "text", x: 0, y: 0, width: 1, height: 0.2, slot: "headline", text: "Hi", style: {} } as Layer,
    { id: "logo", type: "logo", x: 0, y: 0, width: 0.1, height: 0.1, slot: "logo" } as Layer,
    shape("photo-sun"),
  ];

  it("names each kind of layer the engine draws", () => {
    const names = Object.fromEntries(layers.map((layer) => [layer.id, layerNameKey(layer)]));
    expect(names).toEqual({
      "page-0": "pageShape",
      "page-1": "pageShape",
      "motif-10": "motif",
      "motif-2": "motif",
      "motif-0": "motif",
      photo: "photo",
      "photo-frame": "photoFrame",
      panel: "panel",
      "badge-shape": "badgeShape",
      "cta-button": "button",
      "art-extra-0": "motif",
      "logo-plate": "logoPlate",
      headline: "headline",
      logo: "logo",
      "photo-sun": "shape",
    });
    // A photo stand-in (a block of colour while there is no photo) is still the photo.
    expect(layerNameKey(shape("photo", { slot: "photo" }))).toBe("photo");
  });

  it("numbers layers that share a name, by id rather than by stack, so moving one does not rename it", () => {
    const label = (list: Layer[]) => layerLabels(list, (key) => key, (name, number) => `${name} ${number}`);
    const labels = label(layers);
    expect(labels.get("page-0")).toBe("pageShape 1");
    expect(labels.get("page-1")).toBe("pageShape 2");
    expect([labels.get("art-extra-0"), labels.get("motif-0"), labels.get("motif-2"), labels.get("motif-10")]).toEqual([
      "motif 1",
      "motif 2",
      "motif 3",
      "motif 4",
    ]);
    expect(labels.get("panel")).toBe("panel");
    expect(labels.get("headline")).toBe("headline");
    expect(label([...layers].reverse())).toEqual(labels);
  });

  it("has every name in English and Korean", () => {
    const keys = [...new Set(layers.map(layerNameKey)), "quote", "background", "rule", "subhead", "body", "cta", "badge"] as LayerNameKey[];
    for (const messages of [en, ko]) {
      const names = messages.design.layerNames as Record<string, string>;
      for (const key of keys) expect(names[key], key).toBeTruthy();
      expect(messages.design.layerNumbered).toContain("{number}");
    }
  });
});
