"use client";

import "@/components/design/brand-fonts";
import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, DownloadIcon, EyeIcon, EyeOffIcon, Redo2Icon, Undo2Icon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { EditCanvas, pickable, type Geometry } from "@/components/design/editor/edit-canvas";
import { layerLabels, layerNameKey } from "@/components/design/editor/layer-names";
import { PhotoPicker } from "@/components/design/editor/photo-picker";
import { SceneCanvas, usePreparedScene } from "@/components/design/scene-canvas";
import { useDesignInputs } from "@/components/design/use-design-inputs";
import { useSceneImages } from "@/components/design/use-scene-images";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { photoLinks, saveDesign, type PhotoChoice } from "@/lib/design/actions";
import { download, prepareInBrowser, renderBlob, zipFiles } from "@/lib/design/browser/export";
import type { AiPost } from "@/lib/design/ai-post-schema";
import { composeScene, drawnImages, frameContent, frameKinds, frameText } from "@/lib/design/compose";
import { COLOR_REFS, frameKey, textKey, TEXT_SLOTS, type ColorRef, type DesignDoc, type TextSlot } from "@/lib/design/document";
import {
  moveLayer,
  reorderLayer,
  resetFrame,
  setLayerColor,
  setLayerHidden,
  setAiPost,
  setLayout,
  setPhoto,
  setTemplate,
  setText,
} from "@/lib/design/edits";
import type { Composition } from "@/lib/design/layout/schema";
import type { DesignLook, DesignPost, PostDesign } from "@/lib/design/queries";
import { RATIO_KEYS, type Layer, type Ratio } from "@/lib/design/scene";
import { reach } from "@/lib/reach";
import { cn } from "cn";

interface History {
  past: DesignDoc[];
  present: DesignDoc;
  future: DesignDoc[];
}

const HISTORY_LIMIT = 100;
/** Message keys cannot hold the dot in "1.91:1", so sizes are named. */
const RATIO_NAMES: Record<Ratio, "square" | "portrait" | "landscape" | "story"> = {
  "1:1": "square",
  "4:5": "portrait",
  "1.91:1": "landscape",
  "9:16": "story",
};
const NUDGE = 0.005;
/** The template picker's value for the layout the AI composed; no template key looks like it. */
const AI_LAYOUT = "ai-layout";
/** Its value for the finished post the image model made (DesignDoc.aiPost). */
const AI_POST = "ai-post";

/** The brand colour a palette entry stands for. */
function paletteHex(ref: ColorRef, colors: DesignLook["colors"]): string {
  return ref === "white" ? "#ffffff" : ref === "black" ? "#000000" : colors[ref];
}

/**
 * The same document with nothing hidden in one frame and no slot emptied by
 * typing, to list every layer: one a person hid or cleared stays in the list,
 * where they can bring it back.
 */
function listable(doc: DesignDoc, key: string): DesignDoc {
  const text = Object.fromEntries(Object.entries(doc.text).filter(([, value]) => value !== ""));
  const frame = doc.frames[key];
  if (!frame) return { ...doc, text };
  const layers = Object.fromEntries(Object.entries(frame.layers).map(([id, patch]) => [id, { ...patch, hidden: undefined }]));
  return { ...doc, text, frames: { ...doc.frames, [key]: { ...frame, layers } } };
}

function fileStem(campaign: string, post: DesignPost) {
  // Accents go (é → e) but Hangul is put back together, and the cut never splits a character.
  const plain = campaign
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
  const words = Array.from(plain).slice(0, 40).join("").replace(/-$/, "");
  return [words || "campaign", post.channel, post.copy.language].join("-");
}

export function DesignEditor({
  workspace,
  campaign,
  campaignName,
  post,
  design,
  photoUrls: initialPhotoUrls,
  look,
  canEdit,
  notice,
}: {
  workspace: string;
  campaign: string;
  campaignName: string;
  post: DesignPost;
  design: PostDesign;
  photoUrls: Record<string, string>;
  look: DesignLook;
  canEdit: boolean;
  /** Why the graphic cannot be changed, when it cannot. */
  notice: "readOnly" | "locked" | "busy" | null;
}) {
  const t = useTranslations("design");
  const channels = useTranslations("campaigns.channels");
  const common = useTranslations("common");
  const id = useId();

  const [history, setHistory] = useState<History>({ past: [], present: design.doc, future: [] });
  const doc = history.present;
  // The layout the AI composed, kept for this visit so a person who tries a
  // template can come back to it. Taken once, when the editor opens: once a
  // template choice is saved the page's data no longer has it.
  const [composed] = useState<Composition | null>(design.doc.layout ?? null);
  // Likewise the finished post the image model made, so a person can come back to it.
  const [madeByAi] = useState<AiPost | null>(design.doc.aiPost ?? null);
  // Read when a save starts, so a save asked for from a stale render still sends the latest revision.
  const revisionRef = useRef(design.revision);
  const savingRef = useRef(false);
  // Consecutive keystrokes in one text field make one undo step.
  const typingIn = useRef<string | null>(null);
  const [saved, setSaved] = useState(JSON.stringify(design.doc));
  const dirty = JSON.stringify(doc) !== saved;
  const [saving, startSaving] = useTransition();
  const [exporting, setExporting] = useState(false);

  const [ratio, setRatio] = useState<Ratio>(CHANNEL_IMAGES[post.channel as keyof typeof CHANNEL_IMAGES]?.ratios[0] ?? "1:1");
  const [slide, setSlide] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [photoUrls, setPhotoUrls] = useState(initialPhotoUrls);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string; slot: TextSlot; box: Geometry & { fontSize: number; fontFamily: string } } | null>(null);
  const canvasArea = useRef<HTMLDivElement>(null);

  const inputs = useDesignInputs(post, look);
  const kinds = useMemo(() => frameKinds(doc, inputs), [doc, inputs]);
  const current = Math.min(slide, kinds.length - 1);
  const scene = useMemo(() => composeScene(doc, inputs, current, ratio), [doc, inputs, current, ratio]);
  const key = frameKey(current, ratio);
  const allLayers = useMemo(() => composeScene(listable(doc, key), inputs, current, ratio).layers.filter(pickable), [doc, key, inputs, current, ratio]);
  const content = useMemo(() => frameContent(doc, inputs, current), [doc, inputs, current]);
  const written = useMemo(() => frameText(doc, inputs, current), [doc, inputs, current]);
  const { images, loading } = useSceneImages(photoUrls, look.logoUrl);
  const { prepared } = usePreparedScene(scene, images, !loading);
  const editable = canEdit && notice === null;

  /** Records a change; one with the same `run` as the change before it replaces that one in the history. */
  const commit = useCallback((change: (doc: DesignDoc) => DesignDoc, run: string | null = null) => {
    const merge = run !== null && typingIn.current === run;
    typingIn.current = run;
    setHistory((state) => {
      const next = change(state.present);
      if (JSON.stringify(next) === JSON.stringify(state.present)) return state;
      if (merge && state.past.length > 0) return { ...state, present: next, future: [] };
      return { past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: next, future: [] };
    });
  }, []);
  const undo = useCallback(() => {
    typingIn.current = null;
    setHistory((state) =>
      state.past.length === 0
        ? state
        : { past: state.past.slice(0, -1), present: state.past[state.past.length - 1]!, future: [state.present, ...state.future] },
    );
  }, []);
  const redo = useCallback(() => {
    typingIn.current = null;
    setHistory((state) =>
      state.future.length === 0
        ? state
        : { past: [...state.past, state.present], present: state.future[0]!, future: state.future.slice(1) },
    );
  }, []);

  const save = useCallback(() => {
    if (!editable || !dirty || savingRef.current) return;
    const snapshot = doc;
    savingRef.current = true;
    typingIn.current = null;
    startSaving(async () => {
      const result = await reach(() => saveDesign({ workspace, campaign, post: post.id, revision: revisionRef.current, doc: snapshot }));
      savingRef.current = false;
      if (!result) {
        toast.error(common("unexpectedError"));
        return;
      }
      if (result.ok && result.revision !== undefined) {
        revisionRef.current = result.revision;
        setSaved(JSON.stringify(snapshot));
        toast.success(t("saved"));
      } else if (result.error && result.error !== "unexpected") {
        toast.error(t(`errors.${result.error}`));
      } else {
        toast.error(common("unexpectedError"));
      }
    });
  }, [editable, dirty, doc, workspace, campaign, post.id, common, t]);

  // Undo, redo and save from the keyboard, except while typing in a field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const letter = event.key.toLowerCase();
      if (letter === "s") {
        event.preventDefault();
        save();
        return;
      }
      // Inside a field, undo and redo belong to the field.
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (letter === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((letter === "z" && event.shiftKey) || letter === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, save]);

  // Leaving with unsaved changes asks first: closing or reloading the tab, and links inside the app,
  // which change the page without unloading it.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as HTMLElement | null)?.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
      if (new URL(link.href, location.href).origin !== location.origin) return;
      if (!window.confirm(t("leaveWarning"))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, t]);

  // A photo the graphic shows but has no link for yet (the post's own, after
  // "Use the post's photo", the art direction's generated background, or an AI-made post's plates): fetch one.
  const asked = useRef(new Set<string>());
  const shown = drawnImages(doc, post.copy.assetId).join(" ");
  useEffect(() => {
    const missing = shown.split(" ").filter((id) => !!id && !(id in photoUrls) && !asked.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) asked.current.add(id);
    reach(() => photoLinks({ workspace, ids: missing })).then((links) => {
      if (links && Object.keys(links).length > 0) setPhotoUrls((urls) => ({ ...urls, ...links }));
    });
  }, [shown, photoUrls, workspace]);

  const selectedLayer = allLayers.find((layer) => layer.id === selected) ?? null;
  const labels = useMemo(
    () => layerLabels(allLayers, (name) => t(`layerNames.${name}`), (name, number) => t("layerNumbered", { name, number })),
    [allLayers, t],
  );
  const layerName = (layer: Layer) => labels.get(layer.id) ?? t(`layerNames.${layerNameKey(layer)}`);

  // A carousel's slides all use the carousel set, so its only other choice is the AI layout.
  const carousel = post.copy.format === "carousel" && kinds.length > 1;
  const designChoice = doc.aiPost && !carousel ? AI_POST : doc.layout ? AI_LAYOUT : carousel ? "carousel" : doc.template;
  const chooseDesign = (choice: string) => {
    if (choice === AI_POST) {
      if (madeByAi) commit((value) => setAiPost(value, madeByAi));
    } else if (choice === AI_LAYOUT) {
      if (composed) commit((value) => setLayout(value, composed));
    } else {
      // On a carousel this keeps the stored template and only drops the layout.
      commit((value) => setTemplate(value, carousel ? value.template : (choice as TemplateKey)));
    }
    setSelected(null);
    setEditing(null);
  };

  /** Moves or resizes the selected layer by fractions of the canvas. */
  const adjust = (change: Partial<Geometry>) => {
    if (!selectedLayer || !editable) return;
    commit((value) =>
      moveLayer(value, current, ratio, selectedLayer.id, {
        x: selectedLayer.x + (change.x ?? 0),
        y: selectedLayer.y + (change.y ?? 0),
        width: Math.max(0.02, selectedLayer.width + (change.width ?? 0)),
        height: Math.max(0.02, selectedLayer.height + (change.height ?? 0)),
      }),
    );
  };
  const placeExactly = (geometry: Geometry) => {
    if (!selectedLayer || !editable) return;
    commit((value) => moveLayer(value, current, ratio, selectedLayer.id, geometry));
  };

  const exportFrames = async (frames: { slide: number; ratio: Ratio }[]) => {
    setExporting(true);
    try {
      const files = [];
      for (const frame of frames) {
        const prepared = await prepareInBrowser(composeScene(doc, inputs, frame.slide, frame.ratio), images);
        const blob = await renderBlob(prepared, images);
        const slidePart = kinds.length > 1 ? `-${frame.slide + 1}` : "";
        files.push({ name: `${fileStem(campaignName, post)}${slidePart}-${frame.ratio.replace(":", "x")}.jpg`, blob });
      }
      if (files.length === 1) download(files[0]!.blob, files[0]!.name);
      else download(await zipFiles(files), `${fileStem(campaignName, post)}.zip`);
      toast.success(t("downloaded"));
    } catch {
      toast.error(t("errors.export"));
    } finally {
      setExporting(false);
    }
  };

  const typedKey = (slot: TextSlot) => textKey(current, slot);
  const slotOf = (layer: Layer | null): TextSlot | null =>
    layer?.type === "text" && layer.slot && (TEXT_SLOTS as readonly string[]).includes(layer.slot) ? (layer.slot as TextSlot) : null;
  const selectedSlot = slotOf(selectedLayer);
  // The palette entry the selected layer uses: the one picked for it, or else the first with its colour
  // (white and a white background are the same colour, but only one should look chosen).
  const selectedColor = selectedLayer?.type === "text" ? selectedLayer.style.color : selectedLayer?.type === "shape" ? selectedLayer.style.fill : null;
  const pressedColor: ColorRef | undefined = selectedLayer
    ? (doc.frames[key]?.layers[selectedLayer.id]?.color ?? COLOR_REFS.find((ref) => paletteHex(ref, look.colors) === selectedColor?.toLowerCase()))
    : undefined;
  const truncatedNames = (prepared?.truncated ?? [])
    .map((layerId) => allLayers.find((layer) => layer.id === layerId))
    .filter((layer): layer is Layer => Boolean(layer))
    .map(layerName);
  const showsPlaceholder = scene.layers.some((layer) => layer.type === "text" && /\[[^\]]+\]/.test(layer.text)) &&
    [post.copy.headline, post.copy.caption, post.copy.cta, ...post.copy.slides.flatMap((s) => [s.headline ?? "", s.body ?? ""]), ...Object.values(doc.text)].some((text) =>
      text.includes("{{confirm:"),
    );

  return (
    <div className="flex flex-col gap-4">
      <Link
        href={`/${workspace}/campaigns/${campaign}`}
        className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {t("back")}
      </Link>

      <header className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 flex-1 text-2xl font-medium tracking-tight">
          {t("title")} · {channels(post.channel)}
        </h1>
        {editable && (
          <span className="text-sm text-muted-foreground" role="status" data-testid="save-state">
            {saving ? t("saving") : dirty ? t("unsaved") : t("saved")}
          </span>
        )}
        {editable && (
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon" onClick={undo} disabled={history.past.length === 0} aria-label={t("undo")} title={t("undo")}>
              <Undo2Icon />
            </Button>
            <Button type="button" variant="ghost" size="icon" onClick={redo} disabled={history.future.length === 0} aria-label={t("redo")} title={t("redo")}>
              <Redo2Icon />
            </Button>
          </div>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="outline" disabled={exporting || loading} />}>
            <DownloadIcon aria-hidden />
            {exporting ? t("preparing") : t("download")}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            {RATIO_KEYS.map((size) => (
              <DropdownMenuItem key={size} onClick={() => exportFrames([{ slide: current, ratio: size }])}>
                {t("downloadSize", { ratio: t(`ratio.${RATIO_NAMES[size]}`) })}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => exportFrames(kinds.flatMap((_, index) => RATIO_KEYS.map((size) => ({ slide: index, ratio: size }))))}
            >
              {t("downloadAll")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {editable && (
          <Button type="button" onClick={save} disabled={!dirty || saving} data-testid="save-design">
            {t("save")}
          </Button>
        )}
      </header>

      {notice && (
        <Alert>
          <AlertDescription>{t(notice)}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label={t("title")} className="flex min-w-0 flex-col gap-3">
          <div role="group" aria-label={t("sizes")} className="flex flex-wrap gap-1">
            {RATIO_KEYS.map((size) => (
              <Button
                key={size}
                type="button"
                aria-pressed={size === ratio}
                variant={size === ratio ? "secondary" : "ghost"}
                size="sm"
                onClick={() => {
                  setRatio(size);
                  setEditing(null);
                }}
              >
                {t(`ratio.${RATIO_NAMES[size]}`)}
              </Button>
            ))}
          </div>

          <div
            ref={canvasArea}
            tabIndex={0}
            aria-describedby={`${id}-help`}
            onKeyDown={(event) => {
              // Keys typed in the text box over the canvas are for the text.
              if (event.target !== event.currentTarget) return;
              const step = event.shiftKey ? NUDGE * 10 : NUDGE;
              const moves: Record<string, [number, number]> = {
                ArrowLeft: [-step, 0],
                ArrowRight: [step, 0],
                ArrowUp: [0, -step],
                ArrowDown: [0, step],
              };
              const move = moves[event.key];
              if (move && selectedLayer) {
                event.preventDefault();
                // Alt with an arrow resizes: right and down grow, left and up shrink.
                if (event.altKey) adjust({ width: move[0], height: move[1] });
                else adjust({ x: move[0], y: move[1] });
              } else if (event.key === "Escape") setSelected(null);
            }}
            className={cn(
              "relative mx-auto w-full rounded-lg border bg-muted/40 p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring",
              ratio === "9:16" ? "max-w-sm" : ratio === "4:5" ? "max-w-lg" : "max-w-2xl",
            )}
          >
            <p id={`${id}-help`} className="sr-only">
              {t("canvasHelp")}
            </p>
            {prepared ? (
              <div className="relative">
                <EditCanvas
                  prepared={prepared}
                  images={images}
                  selected={selected}
                  editable={editable}
                  label={t("graphicLabel", { channel: channels(post.channel), headline: content.headline })}
                  onSelect={setSelected}
                  onGeometry={(layerId, geometry) => commit((value) => moveLayer(value, current, ratio, layerId, geometry))}
                  onEditText={(layerId, box) => {
                    const layer = allLayers.find((item) => item.id === layerId) ?? null;
                    const slot = slotOf(layer);
                    if (slot) setEditing({ id: layerId, slot, box });
                  }}
                />
                {editing && (
                  <InlineText
                    key={`${editing.id}-${current}-${ratio}`}
                    box={editing.box}
                    lang={post.copy.language}
                    label={t("editText")}
                    initial={written[editing.slot] ?? ""}
                    onDone={(text) => {
                      if (text !== null && text !== (written[editing.slot] ?? "")) {
                        commit((value) => setText(value, current, editing.slot, text));
                      }
                      setEditing(null);
                      canvasArea.current?.focus();
                    }}
                  />
                )}
              </div>
            ) : (
              <SceneCanvas scene={scene} images={images} loading label={t("preparing")} testId="design-loading" />
            )}
            {selectedLayer && (
              <p className="sr-only" aria-live="polite">
                {t("selected", { name: layerName(selectedLayer) })}
              </p>
            )}
          </div>

          {truncatedNames.length > 0 && (
            <Alert data-testid="fit-warning">
              <AlertDescription>{t("fit.truncated", { names: truncatedNames.join(", ") })}</AlertDescription>
            </Alert>
          )}
          {showsPlaceholder && (
            <Alert>
              <AlertDescription>{t("fit.placeholder")}</AlertDescription>
            </Alert>
          )}

          {kinds.length > 1 && (
            <nav aria-label={t("slides")} className="flex flex-wrap gap-2" data-testid="slides">
              {kinds.map((_, index) => (
                <Button
                  key={index}
                  type="button"
                  size="sm"
                  variant={index === current ? "secondary" : "ghost"}
                  aria-current={index === current ? "true" : undefined}
                  onClick={() => {
                    setSlide(index);
                    setSelected(null);
                    setEditing(null);
                  }}
                >
                  {t("slide", { number: index + 1 })}
                </Button>
              ))}
            </nav>
          )}
        </section>

        <aside className="flex flex-col gap-5" aria-label={t("layers")}>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-template`}>{t("template")}</Label>
            {carousel && !composed && !doc.layout ? (
              <p className="text-sm text-muted-foreground">{t("carouselTemplate")}</p>
            ) : (
              <>
                <NativeSelect
                  id={`${id}-template`}
                  value={designChoice}
                  disabled={!editable}
                  aria-describedby={`${id}-template-help`}
                  data-testid="design-choice"
                  onChange={(event) => chooseDesign(event.target.value)}
                >
                  {madeByAi && !carousel && <option value={AI_POST}>{t("aiPost")}</option>}
                  <option value={AI_LAYOUT} disabled={!composed && !doc.layout}>
                    {t("aiLayout")}
                  </option>
                  {(carousel ? (["carousel"] as const) : TEMPLATE_KEYS.filter((key) => key !== "carousel")).map((key) => (
                    <option key={key} value={key}>
                      {t(`templates.${key}`)}
                    </option>
                  ))}
                </NativeSelect>
                <p id={`${id}-template-help`} className="text-xs text-muted-foreground">
                  {designChoice === AI_POST ? t("aiPostHelp") : doc.layout ? t("aiLayoutHelp") : composed ? t("aiLayoutBack") : t("aiLayoutNone")}
                </p>
              </>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">{t("layers")}</h2>
            <ul className="flex flex-col divide-y rounded-md border text-sm" data-testid="layer-list">
              {[...allLayers].reverse().map((layer) => {
                const name = layerName(layer);
                const hidden = !scene.layers.some((drawn) => drawn.id === layer.id);
                return (
                  <li key={layer.id} className={cn("flex items-center gap-1 px-2 py-1", layer.id === selected && "bg-accent")} data-layer={layer.id}>
                    <button
                      type="button"
                      className={cn("min-w-0 flex-1 truncate rounded-sm px-1 py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring", hidden && "text-muted-foreground line-through")}
                      aria-pressed={layer.id === selected}
                      onClick={() => {
                        setSelected(layer.id);
                        canvasArea.current?.focus();
                      }}
                    >
                      {name}
                    </button>
                    {editable && (
                      <>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={t(hidden ? "show" : "hide", { name })} onClick={() => commit((value) => setLayerHidden(value, current, ratio, layer.id, !hidden))}>
                          {hidden ? <EyeOffIcon /> : <EyeIcon />}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("forward", { name })}
                          onClick={() => commit((value) => reorderLayer(value, current, ratio, layer.id, "forward", allLayers.map((item) => item.id)))}
                        >
                          <ArrowUpIcon />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("backward", { name })}
                          onClick={() => commit((value) => reorderLayer(value, current, ratio, layer.id, "backward", allLayers.map((item) => item.id)))}
                        >
                          <ArrowDownIcon />
                        </Button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {editable && (
              <div className="flex flex-col gap-1">
                <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => commit((value) => resetFrame(value, current, ratio))} disabled={!doc.frames[key]}>
                  {t("resetSize")}
                </Button>
                <p className="text-xs text-muted-foreground">{t("resetSizeHelp")}</p>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3" data-testid="properties">
            {!selectedLayer ? (
              <p className="text-sm text-muted-foreground">{t("nothingSelected")}</p>
            ) : (
              <>
                <h2 className="text-sm font-medium">{layerName(selectedLayer)}</h2>
                {selectedSlot && (
                  <TextField
                    id={`${id}-text`}
                    lang={post.copy.language}
                    label={t("text")}
                    help={t("textHelp")}
                    value={written[selectedSlot] ?? ""}
                    typed={typedKey(selectedSlot) in doc.text}
                    disabled={!editable}
                    status={typedKey(selectedSlot) in doc.text ? t("typed") : t("followsPost")}
                    followLabel={t("followPost")}
                    onChange={(text) => commit((value) => setText(value, current, selectedSlot, text), `text-${current}-${selectedSlot}`)}
                    onFollow={() => commit((value) => setText(value, current, selectedSlot, null))}
                    onBlur={() => {
                      typingIn.current = null;
                    }}
                  />
                )}
                {(selectedLayer.type === "text" || selectedLayer.type === "shape") && editable && (
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-1 text-sm">{t("color")}</legend>
                    <div className="flex flex-wrap gap-2">
                      {COLOR_REFS.map((ref) => {
                        const hex = paletteHex(ref, look.colors);
                        return (
                          <button
                            key={ref}
                            type="button"
                            aria-label={t(`colors.${ref}`)}
                            aria-pressed={ref === pressedColor}
                            title={t(`colors.${ref}`)}
                            onClick={() => commit((value) => setLayerColor(value, current, ratio, selectedLayer.id, ref))}
                            className="size-8 rounded-md border outline-none focus-visible:ring-3 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-foreground"
                            style={{ background: hex }}
                          />
                        );
                      })}
                    </div>
                  </fieldset>
                )}
                {editable && (
                  <PlaceFields
                    key={`${selectedLayer.id}-${key}`}
                    id={`${id}-place`}
                    layer={selectedLayer}
                    labels={{ legend: t("place.legend"), x: t("place.x"), y: t("place.y"), width: t("place.width"), height: t("place.height") }}
                    onPlace={placeExactly}
                  />
                )}
                {selectedLayer.slot === "photo" && editable && (
                  <div className="flex flex-col gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setPickerOpen(true)}>
                      {t("changePhoto")}
                    </Button>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="ghost" size="sm" disabled={doc.photo === undefined} onClick={() => commit((value) => setPhoto(value, undefined))}>
                        {t("postPhoto")}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" disabled={doc.photo === null} onClick={() => commit((value) => setPhoto(value, null))}>
                        {t("noPhoto")}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      </div>

      {editable && (
        <PhotoPicker
          workspace={workspace}
          campaign={campaign}
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          onChoose={(photo: PhotoChoice) => {
            setPhotoUrls((urls) => ({ ...urls, [photo.id]: photo.url }));
            commit((value) => setPhoto(value, photo.id));
            setPickerOpen(false);
          }}
        />
      )}
    </div>
  );
}

/** Text for one slot, as written (placeholders included); each run of typing is one undo step. */
function TextField({
  id,
  lang,
  label,
  help,
  value,
  typed,
  disabled,
  status,
  followLabel,
  onChange,
  onFollow,
  onBlur,
}: {
  id: string;
  /** The post's language, which the text is written in. */
  lang: string;
  label: string;
  help: string;
  value: string;
  typed: boolean;
  disabled: boolean;
  status: string;
  followLabel: string;
  onChange: (text: string) => void;
  onFollow: () => void;
  onBlur: () => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        lang={lang}
        value={value}
        rows={3}
        maxLength={500}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
      />
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {status} {help}
      </p>
      {typed && !disabled && (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onFollow}>
          {followLabel}
        </Button>
      )}
    </div>
  );
}

/** Where the selected layer sits and how big it is, in percent of the canvas: a keyboard way to place and resize. */
function PlaceFields({
  id,
  layer,
  labels,
  onPlace,
}: {
  id: string;
  layer: Geometry;
  labels: { legend: string; x: string; y: string; width: string; height: string };
  onPlace: (geometry: Geometry) => void;
}) {
  const percent = (value: number) => String(Math.round(value * 1000) / 10);
  // What is being typed in one field; the others show the layer as it is, so dragging updates them.
  const [typing, setTyping] = useState<{ name: keyof Geometry; text: string } | null>(null);
  const apply = () => {
    if (!typing) return;
    const number = Number.parseFloat(typing.text);
    setTyping(null);
    if (!Number.isFinite(number)) return;
    const value = typing.name === "width" || typing.name === "height" ? Math.max(0.02, number / 100) : number / 100;
    onPlace({ ...layer, [typing.name]: value });
  };
  return (
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="col-span-2 mb-1 text-sm">{labels.legend}</legend>
      {(["x", "y", "width", "height"] as const).map((name) => (
        <div key={name} className="flex flex-col gap-1">
          <Label htmlFor={`${id}-${name}`} className="text-xs">
            {labels[name]}
          </Label>
          <input
            id={`${id}-${name}`}
            type="number"
            inputMode="decimal"
            step="0.5"
            value={typing?.name === name ? typing.text : percent(layer[name])}
            onChange={(event) => setTyping({ name, text: event.target.value })}
            onBlur={apply}
            onKeyDown={(event) => {
              if (event.key === "Enter") apply();
            }}
            className="h-8 w-full rounded-md border bg-transparent px-2 text-sm tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring"
          />
        </div>
      ))}
    </fieldset>
  );
}

/** Typing over the text on the canvas: Enter with Shift adds a line, Enter alone or leaving saves, Escape cancels. */
function InlineText({
  box,
  lang,
  label,
  initial,
  onDone,
}: {
  box: Geometry & { fontSize: number; fontFamily: string };
  /** The post's language, so the field wraps like the canvas behind it, not like the page around it. */
  lang: string;
  label: string;
  initial: string;
  onDone: (text: string | null) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setTextValue] = useState(initial);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <textarea
      ref={field}
      lang={lang}
      aria-label={label}
      data-testid="inline-text"
      value={text}
      maxLength={500}
      onChange={(event) => setTextValue(event.target.value)}
      onBlur={() => finish(text)}
      onKeyDown={(event) => {
        // The canvas around it moves layers with these keys; here they are for the text.
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        } else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          finish(text);
        }
      }}
      className="absolute resize-none rounded-sm border-2 border-primary bg-background/95 p-0 text-foreground outline-none"
      style={{
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
        fontSize: box.fontSize,
        fontFamily: box.fontFamily,
        lineHeight: 1.2,
      }}
    />
  );
}
