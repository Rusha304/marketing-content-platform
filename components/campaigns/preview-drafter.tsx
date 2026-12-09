"use client";

import "@/components/design/brand-fonts";
import { useEffect } from "react";
import { drawUntilSettled, hasDrawFailure, setDrawFailure, type DrawOutcome } from "@/components/campaigns/preview-drawing";
import { useDesignInputs } from "@/components/design/use-design-inputs";
import { claimPreview, submitPreviews } from "@/lib/campaigns/preview-actions";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { loadImage, prepareInBrowser, renderBlob } from "@/lib/design/browser/export";
import { composeScene, drawnImages, frameKinds } from "@/lib/design/compose";
import { cutoutKey } from "@/lib/design/cutout-key";
import type { DesignLook, DesignPost, PostDesign } from "@/lib/design/queries";
import type { SceneImages } from "@/lib/design/render";
import type { Ratio } from "@/lib/design/scene";
import { put } from "@/lib/library/upload-client";
import { reach } from "@/lib/reach";

export interface DraftEntry {
  post: DesignPost;
  design: PostDesign;
  /** The review round: a post back from polishing is drawn again even when its design did not change. */
  round: number;
}

/** A carousel is reviewed from its first slides; a single image at every size its channel takes. */
const MAX_SLIDES = 4;
/** Posts drawn at once by one page: enough to keep the reviewer busy, few enough to keep the page smooth. */
const AT_ONCE = 2;
/** How often a post is tried again when another page holds it or drawing failed. */
const RETRY_MS = 8_000;
/**
 * Failed tries before the page stops and asks the person to try again, each
 * about a minute in all: eight looks 8 s apart without an answer, or two
 * drawings that broke (the page's own claim keeps the post for 45 s after one).
 */
const MAX_FAILURES = 8;
const MAX_CLAIMED_FAILURES = 2;

/** Drawings underway on this page (post, revision, round), so a re-render or remount never starts a second. */
const drawing = new Set<string>();
/**
 * How many mounted drafters show each drawing. A drawing whose post has moved
 * on (or whose page was left) stops at its next try; counted rather than
 * flagged, as development mounts every effect twice.
 */
const shown = new Map<string, number>();

/** Waits before the next try, or less when the connection comes back. */
function pause(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, RETRY_MS);
    window.addEventListener("online", done);
  });
}

let free = AT_ONCE;
const waiting: (() => void)[] = [];
async function slot(): Promise<() => void> {
  if (free > 0) free -= 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  return () => {
    const next = waiting.shift();
    if (next) next();
    else free += 1;
  };
}

/**
 * Draws the posts that wait for the AI review, off screen, and hands them
 * over: claim, draw every frame, upload, submit. Nothing is shown; the
 * progress panel says what is happening. One post at a time per page keeps
 * the browser responsive; another open page takes the next post.
 */
export function PreviewDrafter({
  workspace,
  entries,
  photoUrls,
  look,
  publicKey,
}: {
  workspace: string;
  entries: DraftEntry[];
  photoUrls: Record<string, string>;
  look: DesignLook;
  publicKey: string;
}) {
  return (
    <>
      {entries.map((entry) => (
        <Drafter
          key={`${entry.post.id}:${entry.design.revision}:${entry.round}`}
          workspace={workspace}
          entry={entry}
          photoUrls={photoUrls}
          look={look}
          publicKey={publicKey}
        />
      ))}
    </>
  );
}

function Drafter({
  workspace,
  entry,
  photoUrls,
  look,
  publicKey,
}: {
  workspace: string;
  entry: DraftEntry;
  photoUrls: Record<string, string>;
  look: DesignLook;
  publicKey: string;
}) {
  const inputs = useDesignInputs(entry.post, look);
  useEffect(() => {
    const id = entry.post.id;
    // Once per post, revision and round, whatever re-renders or remounts
    // (development runs every effect twice). A drawing is never cancelled
    // halfway: a claimed post is finished, or its claim lapses for a retry.
    const key = `${id}:${entry.design.revision}:${entry.round}`;
    shown.set(key, (shown.get(key) ?? 0) + 1);
    const attempt = async (): Promise<DrawOutcome> => {
      const release = await slot();
      let claimed = false;
      try {
        const doc = entry.design.doc;
        const kinds = frameKinds(doc, inputs);
        const ratios = CHANNEL_IMAGES[entry.post.channel as keyof typeof CHANNEL_IMAGES]?.ratios ?? (["1:1"] as const);
        const frames =
          kinds.length > 1
            ? kinds.slice(0, MAX_SLIDES).map((_, slide) => ({ slide, ratio: ratios[0] as Ratio }))
            : ratios.map((ratio) => ({ slide: 0, ratio: ratio as Ratio }));
        const claim = await reach(() => claimPreview({ workspace, post: id, frames }));
        if (!claim) return "failed";
        // Another page is drawing it, or it no longer needs drawing: look again later in case that page closed.
        if ("skip" in claim) return "busy";
        if (!("token" in claim)) return "failed";
        claimed = true;

        const images: SceneImages = { photos: {}, logo: look.logoUrl ? await loadImage(look.logoUrl).catch(() => null) : null };
        // Its photo, any generated background and an AI-made post's plates, and the photo's cutout
        // when it has one, for a layout that stands the product on its own colours.
        const photo = doc.photo === undefined ? entry.post.copy.assetId : doc.photo;
        for (const asset of [...drawnImages(doc, entry.post.copy.assetId), photo ? cutoutKey(photo) : null]) {
          if (asset && photoUrls[asset]) {
            const image = await loadImage(photoUrls[asset]).catch(() => null);
            if (image) images.photos[asset] = image;
          }
        }
        for (const upload of claim.uploads) {
          const scene = composeScene(doc, inputs, upload.slide, upload.ratio as Ratio);
          const prepared = await prepareInBrowser(scene, images);
          const blob = await renderBlob(prepared, images, { type: "image/jpeg", quality: 0.82, pixelRatio: 1 });
          await put(upload.url, blob, publicKey);
        }
        const submitted = await reach(() => submitPreviews({ workspace, post: id, token: claim.token, ratios: claim.uploads.map((upload) => upload.ratio) }));
        if (submitted && "ok" in submitted) return "done";
        // The claim lapsed and another page took the post, or it moved on: not this page's failure.
        return submitted && submitted.error === "stale" ? "busy" : "failed_claimed";
      } catch (error) {
        // The claim lapses on its own; this page or another tries again.
        console.warn("Could not draw a preview:", error instanceof Error ? error.message : error);
        return claimed ? "failed_claimed" : "failed";
      } finally {
        release();
      }
    };
    const run = async () => {
      if (drawing.has(key)) return;
      drawing.add(key);
      const outcome = await drawUntilSettled({
        attempt,
        wanted: () => shown.has(key),
        online: () => navigator.onLine,
        pause,
        maxFailures: MAX_FAILURES,
        maxClaimedFailures: MAX_CLAIMED_FAILURES,
      });
      drawing.delete(key);
      if (outcome !== "gave_up" || !shown.has(key)) return;
      // Said on the progress panel, with a button to start again; coming back
      // online starts again by itself, as a dropped connection is the usual cause.
      const again = () => {
        window.removeEventListener("online", again);
        if (!hasDrawFailure(key)) return;
        setDrawFailure(key, null);
        void run();
      };
      window.addEventListener("online", again);
      setDrawFailure(key, again);
    };
    if (!drawing.has(key) && !hasDrawFailure(key)) void run();
    return () => {
      const left = (shown.get(key) ?? 1) - 1;
      if (left > 0) {
        shown.set(key, left);
        return;
      }
      shown.delete(key);
      // Nobody shows the post any more: a later visit starts afresh.
      setDrawFailure(key, null);
    };
    // Drawn once per design revision and round (the key); inputs settle with the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
