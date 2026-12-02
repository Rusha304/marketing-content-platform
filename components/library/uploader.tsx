"use client";

import { UploadCloudIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { inspectVideo } from "@/components/library/video-frames";
import { ACCEPTED_TYPES, isAcceptedMime, limits, maxUploadBytes } from "@/lib/config";
import { addUrl, finishUpload, prepareUpload } from "@/lib/library/actions";
import { cn } from "cn";

type Role = "fact_source" | "style_reference" | "asset_only";
const ROLES: Role[] = ["fact_source", "style_reference", "asset_only"];

type FileError = "type" | "size" | "quota" | "videoLength" | "network" | "notAllowed" | "unexpected";
type Item = {
  key: string;
  file: File;
  /** How the file is used, fixed when it was added. */
  role: Role;
  state: "waiting" | "hashing" | "uploading" | "done" | "duplicate" | "failed";
  progress: number;
  error?: FileError;
  sourceId?: string;
};

const BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

/** Browsers often report office files and MOV videos with an empty or vague type. */
function mimeOf(file: File): string {
  if (isAcceptedMime(file.type)) return file.type;
  return BY_EXTENSION[file.name.split(".").at(-1)?.toLowerCase() ?? ""] ?? file.type;
}

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function put(url: string, body: Blob, publicKey: string, onProgress?: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", body);
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("apikey", publicKey);
    request.setRequestHeader("x-upsert", "false");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error(String(request.status))));
    request.onerror = () => reject(new Error("network"));
    request.send(form);
  });
}

const MB = 1024 * 1024;

export function Uploader({ workspace, publicKey }: { workspace: string; publicKey: string }) {
  const t = useTranslations("library");
  const router = useRouter();
  const [role, setRole] = useState<Role>("fact_source");
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const queue = useRef<Item[]>([]);
  const id = useId();

  const update = (key: string, change: Partial<Item>) =>
    setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));

  async function process(item: Item) {
    const mime = mimeOf(item.file);
    if (!isAcceptedMime(mime)) return update(item.key, { state: "failed", error: "type" });
    const kind = ACCEPTED_TYPES[mime];
    if (item.file.size > maxUploadBytes(kind)) return update(item.key, { state: "failed", error: "size" });

    update(item.key, { state: "hashing" });
    let frames: Blob[] = [];
    if (kind === "video") {
      const video = await inspectVideo(item.file, limits.ingest.keyframes);
      if (video && video.duration > limits.upload.videoSeconds + 0.5) {
        return update(item.key, { state: "failed", error: "videoLength" });
      }
      frames = video?.frames ?? [];
    }
    const hash = await sha256(item.file);
    const prepared = await prepareUpload({
      workspace,
      role: item.role,
      name: item.file.name,
      mime,
      size: item.file.size,
      sha256: hash,
    });
    if (!prepared.ok) {
      if ("duplicateOf" in prepared) return update(item.key, { state: "duplicate", sourceId: prepared.duplicateOf });
      return update(item.key, { state: "failed", error: prepared.error });
    }

    update(item.key, { state: "uploading", progress: 0, sourceId: prepared.sourceId });
    try {
      await put(prepared.uploadUrl, new File([item.file], item.file.name, { type: mime }), publicKey, (p) =>
        update(item.key, { progress: p }),
      );
      // Frames are a bonus: a failed frame never fails the upload.
      await Promise.allSettled(
        frames.slice(0, prepared.frameUrls.length).map((frame, i) => put(prepared.frameUrls[i]!, frame, publicKey)),
      );
    } catch {
      return update(item.key, { state: "failed", error: "network" });
    }
    const finished = await finishUpload(workspace, prepared.sourceId);
    update(item.key, finished.ok ? { state: "done", progress: 1 } : { state: "failed", error: "unexpected" });
  }

  /** Uploads queued files one at a time; files added meanwhile join the queue. */
  async function drain() {
    if (running.current) return;
    running.current = true;
    try {
      for (let item = queue.current.shift(); item; item = queue.current.shift()) {
        try {
          await process(item);
        } catch {
          // A server call that never arrives (offline, page closing) must not
          // leave the row spinning.
          update(item.key, { state: "failed", error: "network" });
        }
      }
    } finally {
      running.current = false;
      // Offline, a refresh would make Next fall back to a full page load and
      // throw away the list with its Retry buttons.
      if (navigator.onLine) router.refresh();
    }
  }

  function enqueue(next: Item[]) {
    queue.current.push(...next);
    void drain();
  }

  function add(files: FileList | File[]) {
    const next = [...files].map((file) => ({
      key: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
      file,
      role,
      state: "waiting" as const,
      progress: 0,
    }));
    setItems((list) => [...next, ...list]);
    enqueue(next);
  }

  const done = items.filter((item) => item.state === "done" || item.state === "duplicate").length;
  const finishedAll = items.length > 0 && items.every((item) => ["done", "duplicate", "failed"].includes(item.state));
  const failed = items.filter((item) => item.state === "failed").length;
  const announced = useRef("");
  useEffect(() => {
    if (!finishedAll) return;
    const key = items.map((item) => item.key).join();
    if (announced.current === key) return;
    announced.current = key;
    const message = t("batchSummary", { done, total: items.length });
    if (failed) toast.error(message);
    else toast.success(message);
  }, [finishedAll, items, done, failed, t]);

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 rounded-lg border p-4">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t("uploadTitle")}
      </h2>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">{t("useAs")}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {ROLES.map((option) => (
            <label
              key={option}
              className="flex cursor-pointer gap-2 rounded-md border p-3 text-sm has-checked:border-primary has-checked:bg-muted/60 has-focus-visible:ring-2 has-focus-visible:ring-ring"
            >
              <input
                type="radio"
                name={`${id}-role`}
                value={option}
                checked={role === option}
                onChange={() => setRole(option)}
                className="mt-0.5 accent-primary"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{t(`roles.${option}`)}</span>
                <span className="text-muted-foreground">{t(`roleHelp.${option}`)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (event.dataTransfer.files.length) add(event.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors duration-150",
          dragging ? "border-primary bg-muted/60" : "border-border",
        )}
      >
        <UploadCloudIcon aria-hidden className="size-6 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{t("dropHere")}</p>
        <Button type="button" onClick={() => input.current?.click()}>
          {t("chooseFiles")}
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept=".pdf,.pptx,.docx,.png,.jpg,.jpeg,.webp,.mp4,.mov"
          data-testid="file-input"
          onChange={(event) => {
            if (event.target.files?.length) add(event.target.files);
            event.target.value = "";
          }}
        />
        <p className="text-xs text-muted-foreground">
          {t("accepted", {
            documentMb: limits.upload.documentBytes / MB,
            imageMb: limits.upload.imageBytes / MB,
            videoMb: limits.upload.videoBytes / MB,
            videoSeconds: limits.upload.videoSeconds,
          })}
        </p>
      </div>

      <p className="text-xs text-muted-foreground">{t("privacy")}</p>

      {items.length > 0 && (
        <>
          <p aria-live="polite" className="sr-only">
            {t("batchSummary", { done, total: items.length })}
          </p>
          <ul className="flex flex-col divide-y rounded-md border" data-testid="upload-list">
            {items.map((item) => (
              <UploadRow
                key={item.key}
                item={item}
                workspace={workspace}
                onRetry={() => {
                  update(item.key, { state: "waiting", error: undefined, progress: 0 });
                  enqueue([{ ...item, state: "waiting", error: undefined, progress: 0 }]);
                }}
                onDismiss={() => setItems((list) => list.filter((other) => other.key !== item.key))}
              />
            ))}
          </ul>
        </>
      )}

      <AddUrlForm workspace={workspace} role={role} />
    </section>
  );
}

function UploadRow({
  item,
  workspace,
  onRetry,
  onDismiss,
}: {
  item: Item;
  workspace: string;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations("library");
  const format = useFormatter();
  const percent = Math.round(item.progress * 100);
  const size =
    item.file.size >= MB
      ? format.number(item.file.size / MB, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 })
      : format.number(Math.max(1, Math.round(item.file.size / 1024)), { style: "unit", unit: "kilobyte" });
  return (
    <li className="flex flex-col gap-1.5 px-3 py-2 text-sm" data-state={item.state}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 truncate" title={item.file.name}>
          {item.file.name}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {size}
        </span>
        <span className="shrink-0 text-xs font-medium">{t(`fileStatus.${item.state}`)}</span>
        {item.state === "failed" && item.error !== "type" && item.error !== "size" && (
          <Button type="button" variant="outline" size="xs" onClick={onRetry}>
            {t("retry")}
          </Button>
        )}
        {["done", "duplicate", "failed"].includes(item.state) && (
          <Button type="button" variant="ghost" size="icon-xs" onClick={onDismiss} aria-label={t("cancel")}>
            <XIcon aria-hidden />
          </Button>
        )}
      </div>
      {item.state === "uploading" && (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={item.file.name}
          className="h-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full origin-left bg-primary transition-transform duration-200 ease-linear"
            style={{ transform: `scaleX(${item.progress})` }}
          />
        </div>
      )}
      {item.state === "failed" && item.error && (
        <p className="text-xs text-destructive">
          {t(`fileErrors.${item.error}`, { seconds: limits.upload.videoSeconds })}
        </p>
      )}
      {item.state === "duplicate" && item.sourceId && (
        <Link className="text-xs underline underline-offset-4" href={`/${workspace}/library/${item.sourceId}`}>
          {t("fileStatus.duplicate")}
        </Link>
      )}
    </li>
  );
}

function AddUrlForm({ workspace, role }: { workspace: string; role: Role }) {
  const t = useTranslations("library");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState(addUrl, {});
  const id = useId();
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) {
      toast.success(t("urlAdded"));
      form.current?.reset();
    }
  }, [state, t]);

  return (
    <form ref={form} action={action} className="flex flex-col gap-2 border-t pt-4">
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="role" value={role} />
      <Label htmlFor={`${id}-url`}>{t("urlLabel")}</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={`${id}-url`}
          name="url"
          type="url"
          inputMode="url"
          placeholder={t("urlPlaceholder")}
          required
          aria-invalid={state.error === "invalid" || undefined}
          aria-describedby={state.error ? `${id}-error` : undefined}
        />
        <Button type="submit" variant="outline" disabled={pending} className="shrink-0">
          {pending ? common("loading") : t("addUrlButton")}
        </Button>
      </div>
      {state.error && (
        <Alert variant="destructive" id={`${id}-error`}>
          <AlertDescription>
            {state.error === "notAllowed" ? t("fileErrors.notAllowed") : common("unexpectedError")}
          </AlertDescription>
        </Alert>
      )}
    </form>
  );
}
