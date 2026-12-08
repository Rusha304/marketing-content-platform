"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { campaignPulse } from "@/lib/campaigns/progress-actions";
import { reach } from "@/lib/reach";

/** How long a refresh may take to land before the same change asks for one again. */
const REFRESH_AGAIN_MS = 10_000;

/**
 * Keeps the campaign page current while its posts are being made: it asks
 * for a small fingerprint of the pipeline often and re-reads the page only
 * when it differs from the one the page was rendered with, so a finished
 * post shows within a second or two.
 */
export function LiveCampaign({
  workspace,
  campaign,
  active,
  signature,
  everyMs = 1500,
}: {
  workspace: string;
  campaign: string;
  active: boolean;
  /** The fingerprint of what the page shows, from the server render (see pulseSignature). */
  signature: string;
  everyMs?: number;
}) {
  const router = useRouter();
  // Compared with what the page shows rather than with the previous answer:
  // a change between the server render and the first answer is caught too.
  const shown = useRef(signature);
  // The change a refresh was last asked for, and when: asked once, and again
  // only if it has not landed after a while (a dropped request, say).
  const asked = useRef<{ signature: string; at: number } | null>(null);
  useEffect(() => {
    shown.current = signature;
  }, [signature]);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === "visible" && navigator.onLine) {
        const pulse = await reach(() => campaignPulse(workspace, campaign));
        if (pulse && pulse.signature !== shown.current) {
          const last = asked.current;
          if (!last || last.signature !== pulse.signature || Date.now() - last.at > REFRESH_AGAIN_MS) {
            asked.current = { signature: pulse.signature, at: Date.now() };
            router.refresh();
          }
        }
      }
      timer = setTimeout(tick, everyMs);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, workspace, campaign, everyMs, router]);
  return null;
}
