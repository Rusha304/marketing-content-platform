"use client";

import { LoaderCircleIcon, UploadCloudIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CharacterCount } from "@/components/forms/character-count";
import { CAMPAIGN_TEXT_LIMITS } from "@/lib/campaigns/model";
import { readCampaignMaterial } from "@/lib/campaigns/actions";
import { MAX_CAMPAIGN_FILES } from "@/lib/campaigns/model";
import type { CampaignFile, KeyDetail } from "@/lib/campaigns/queries";
import { ACCEPTED_TYPES, isAcceptedMime, limits, maxUploadBytes } from "@/lib/config";
import { finishUpload, prepareUpload, removeCampaignFile } from "@/lib/library/actions";
import { mimeOf, put, sha256 } from "@/lib/library/upload-client";
import { reach } from "@/lib/reach";
import { cn } from "cn";

const MB = 1024 * 1024;

/** A file being sent from this page, before the server lists it. */
type Sending = { key: string; name: string; error?: "type" | "size" | "quota" | "network" | "business" | "campaign" | "unexpected" };

/** Whether a file is still being read: the campaign waits for it, or it would be written without it. */
export const isReading = (file: CampaignFile) => ["uploading", "pending", "processing", "needs_model"].includes(file.status);

/**
 * The files dropped in this form, kept for this tab (a reload keeps them).
 * Only these go with the campaign: a file left in another tab's form, or in
 * one given up yesterday, is never sent with this one.
 */
const store = (workspace: string) => `campaign-files:${workspace}`;
function remembered(workspace: string): Set<string> {
  try {
    const list: unknown = JSON.parse(sessionStorage.getItem(store(workspace)) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}
function remember(workspace: string, ids: Set<string>) {
  try {
    sessionStorage.setItem(store(workspace), JSON.stringify([...ids]));
  } catch {
    // Storage may be off: the files still go with this form while it is open.
  }
}

/**
 * The optional "what's this campaign about?" step: a flyer or promo sheet
 * dropped here, or the offer typed in, belongs to this campaign alone. Its
 * files wait for the campaign (the server lists them again after a reload)
 * and are read before the form can be sent.
 */
export function CampaignMaterial({
  workspace,
  publicKey,
  initial,
  onChange,
  offer,
  onOffer,
  offerInvalid = false,
}: {
  workspace: string;
  publicKey: string;
  initial: CampaignFile[];
  /** The offer as typed; held by the form so a failed send keeps it. */
  offer: string;
  onOffer: (offer: string) => void;
  offerInvalid?: boolean;
  /** `details` is null when only the files or the busy flag changed. */
  onChange: (files: CampaignFile[], details: KeyDetail[] | null, busy: boolean) => void;
}) {
  const t = useTranslations("campaigns.form.material");
  const library = useTranslations("library");
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<CampaignFile[]>([]);
  const [sending, setSending] = useState<Sending[]>([]);
  // This form's own files, and how many are still on their way (counted at once, not at the next render).
  const mine = useRef<Set<string>>(new Set());
  const inFlight = useRef(0);
  const [dragging, setDragging] = useState(false);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  });

  async function refresh() {
    const material = await reach(() => readCampaignMaterial(workspace));
    if (!material) return null;
    const list = material.files.filter((file) => mine.current.has(file.id));
    const ids = new Set(list.map((file) => file.id));
    setFiles(list);
    changed.current(
      list,
      material.details.filter((detail) => ids.has(detail.sourceId)),
      list.some(isReading) || inFlight.current > 0,
    );
    return material;
  }

  const reading = files.some(isReading);
  const busy = reading || sending.some((item) => !item.error);
  useEffect(() => {
    changed.current(files, null, busy);
    // Only the busy flag: the details arrive with refresh().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);
  useEffect(() => {
    // Files this tab dropped before a reload: listed again, their details read once.
    if (!initial.length) return;
    const timer = setTimeout(() => {
      mine.current = remembered(workspace);
      if (initial.some((file) => mine.current.has(file.id))) void refresh();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading]);

  const own = (id: string) => {
    mine.current.add(id);
    remember(workspace, mine.current);
  };

  async function send(file: File) {
    inFlight.current += 1;
    try {
      await sendOne(file);
    } finally {
      inFlight.current -= 1;
    }
  }

  async function sendOne(file: File) {
    const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
    const fail = (error: Sending["error"]) => setSending((list) => list.map((item) => (item.key === key ? { ...item, error } : item)));
    setSending((list) => [...list, { key, name: file.name }]);
    const mime = mimeOf(file);
    // Documents and pictures: a video's frames are captured by the Library's uploader, not here.
    if (!isAcceptedMime(mime) || ACCEPTED_TYPES[mime] === "video") return fail("type");
    if (file.size > maxUploadBytes(ACCEPTED_TYPES[mime])) return fail("size");
    const prepared = await reach(async () =>
      prepareUpload({ workspace, role: "fact_source", name: file.name, mime, size: file.size, sha256: await sha256(file), forCampaign: true }),
    );
    if (!prepared) return fail("network");
    if (!prepared.ok) {
      if ("duplicateOf" in prepared) {
        // Already dropped by this person for a campaign: it is this form's now. A business file every campaign uses anyway.
        if (prepared.duplicateScope === "pending") {
          own(prepared.duplicateOf);
          await refresh();
          return setSending((list) => list.filter((item) => item.key !== key));
        }
        return fail(prepared.duplicateScope);
      }
      return fail(prepared.error === "quota" ? "quota" : "unexpected");
    }
    try {
      await put(prepared.uploadUrl, new File([file], file.name, { type: mime }), publicKey);
    } catch {
      return fail("network");
    }
    own(prepared.sourceId);
    const finished = await reach(() => finishUpload(workspace, prepared.sourceId));
    if (!finished?.ok) return fail("unexpected");
    // Listed first, so the form never holds a moment without the new file while it can be sent.
    await refresh();
    setSending((list) => list.filter((item) => item.key !== key));
  }

  async function add(list: FileList | File[]) {
    const room = MAX_CAMPAIGN_FILES - files.length - sending.filter((item) => !item.error).length;
    for (const file of [...list].slice(0, Math.max(0, room))) await send(file);
  }

  async function remove(file: CampaignFile) {
    // Only ever this person's file still waiting: one a campaign has taken since is left alone, and leaves this form.
    await reach(() => removeCampaignFile(workspace, file.id));
    mine.current.delete(file.id);
    remember(workspace, mine.current);
    await refresh();
  }

  return (
    <fieldset className="flex flex-col gap-3" aria-describedby={`${id}-help`} data-testid="campaign-material">
      <legend className="mb-1 text-sm font-medium">{t("title")}</legend>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t("help")}
      </p>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (event.dataTransfer.files.length) void add(event.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors duration-150",
          dragging ? "border-primary bg-muted/60" : "border-border",
        )}
      >
        <UploadCloudIcon aria-hidden className="size-5 text-muted-foreground" />
        <Button type="button" variant="outline" onClick={() => input.current?.click()}>
          {library("chooseFiles")}
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept=".pdf,.pptx,.docx,.png,.jpg,.jpeg,.webp"
          data-testid="campaign-file-input"
          onChange={(event) => {
            if (event.target.files?.length) void add(event.target.files);
            event.target.value = "";
          }}
        />
        <p className="text-xs text-muted-foreground">
          {t("accepted", { documentMb: limits.upload.documentBytes / MB, imageMb: limits.upload.imageBytes / MB })}
        </p>
      </div>
      {(files.length > 0 || sending.length > 0) && (
        <ul className="flex flex-col divide-y rounded-md border text-sm" data-testid="campaign-files">
          {files.map((file) => (
            <li key={file.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate [overflow-wrap:anywhere]" title={file.title}>
                {file.title}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground" role="status">
                {isReading(file) ? t("reading") : file.status === "ready" ? t("ready") : t("failed")}
              </span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t("remove", { name: file.title })} onClick={() => void remove(file)} className="shrink-0">
                <XIcon aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
          {sending.map((item) => (
            <li key={item.key} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate [overflow-wrap:anywhere]" title={item.name}>
                {item.name}
              </span>
              {item.error ? (
                <>
                  <span className={cn("shrink-0 text-xs", item.error === "business" ? "text-muted-foreground" : "text-destructive")}>
                    {t(`errors.${item.error}`)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("dismiss")}
                    onClick={() => setSending((list) => list.filter((other) => other.key !== item.key))}
                    className="shrink-0"
                  >
                    <XIcon aria-hidden className="size-4" />
                  </Button>
                </>
              ) : (
                <LoaderCircleIcon aria-label={t("uploading")} className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
              )}
            </li>
          ))}
        </ul>
      )}
      {files.map((file) => (
        <input key={file.id} type="hidden" name="campaignFiles" value={file.id} />
      ))}
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-offer`}>{t("offer")}</Label>
        <Textarea
          id={`${id}-offer`}
          name="offer"
          maxLength={CAMPAIGN_TEXT_LIMITS.offer.max}
          rows={2}
          placeholder={t("offerPlaceholder")}
          value={offer}
          onChange={(event) => onOffer(event.target.value)}
          aria-invalid={offerInvalid || undefined}
          aria-describedby={`${id}-offer-count`}
        />
        <CharacterCount id={`${id}-offer-count`} value={offer} max={CAMPAIGN_TEXT_LIMITS.offer.max} />
      </div>
    </fieldset>
  );
}
