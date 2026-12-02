/**
 * Reads a video's length and captures evenly spaced frames in the browser.
 * Anything this cannot decode (some MOV files) returns null and the upload
 * goes ahead without frames; the server checks the length again either way.
 */
export async function inspectVideo(file: File, frames: number): Promise<{ duration: number; frames: Blob[] } | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;

  const once = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 10_000);
      video.addEventListener(event, () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      video.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("decode"));
      }, { once: true });
    });

  try {
    await once("loadedmetadata");
    let duration = video.duration;
    if (!Number.isFinite(duration)) {
      // Some recordings only know their length after seeking to the end.
      video.currentTime = 1e9;
      await once("durationchange");
      duration = video.duration;
    }
    if (!Number.isFinite(duration) || duration <= 0) return null;

    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, 1));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext("2d");
    const captured: Blob[] = [];
    if (context && canvas.width > 0) {
      for (let i = 0; i < frames; i++) {
        video.currentTime = (duration * (i + 0.5)) / frames;
        await once("seeked");
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.8));
        // Browsers that cannot encode WebP fall back to PNG; those frames are skipped.
        if (blob?.type === "image/webp") captured.push(blob);
      }
    }
    return { duration, frames: captured };
  } catch {
    return null;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
