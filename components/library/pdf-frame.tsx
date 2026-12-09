"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { linkExpiry } from "@/lib/library/preview";

/** A link this close to running out is renewed rather than shown. */
const MARGIN_MS = 30_000;

/**
 * A PDF in the browser's own viewer, from a short-lived storage link made when
 * the page was drawn. It keeps the first link, so a refresh of the page (a fact
 * confirmed, say) does not reload the PDF and lose the place. A page shown
 * again from history after that link ran out asks for a new one and shows it.
 * No sandbox: browsers will not show a PDF in a sandboxed frame.
 */
export function PdfFrame({ src, title }: { src: string; title: string }) {
  const router = useRouter();
  const [kept, setKept] = useState({ src, renewing: false });
  if (kept.renewing && src !== kept.src) setKept({ src, renewing: false });
  useEffect(() => {
    const expiry = linkExpiry(kept.src);
    if (expiry === null) return;
    // Checked once shown: a link still good is kept for as long as the PDF is open.
    const timer = setTimeout(() => {
      if (Date.now() < expiry - MARGIN_MS) return;
      setKept((current) => ({ ...current, renewing: true }));
      router.refresh();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <iframe src={kept.src} title={title} className="h-[75vh] min-h-96 w-full rounded-lg border bg-muted" data-testid="file-preview" />;
}
