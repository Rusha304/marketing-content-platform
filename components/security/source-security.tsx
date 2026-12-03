import { ShieldAlertIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ReleaseButton } from "@/components/security/security-buttons";
import type { Json } from "@/lib/db/types";

interface Held {
  ordinal: number;
  page: number | null;
  content: string;
  injection_score: number;
}

/** What the safety checks found in a source: held-back text, blocked links, hidden instructions. */
export async function SourceSecurity({
  workspace,
  source,
  security,
  held,
  isOwner,
}: {
  workspace: string;
  source: string;
  security: Json;
  held: Held[];
  isOwner: boolean;
}) {
  const t = await getTranslations("security");
  const info = (security && typeof security === "object" && !Array.isArray(security) ? security : {}) as {
    signals?: string[];
    hidden_instructions?: boolean;
    links_blocked?: { url: string; reasons: string[] }[];
  };
  const blocked = info.links_blocked ?? [];
  if (held.length === 0 && blocked.length === 0 && !info.hidden_instructions) return null;
  const signal = (code: string) => (t.has(`signals.${code}` as never) ? t(`signals.${code}` as "signals.override") : code);
  const reason = (code: string) => (t.has(`reasons.${code}` as never) ? t(`reasons.${code}` as "reasons.macros") : code);

  return (
    <section aria-labelledby="source-security-title" className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4" data-testid="source-security">
      <h2 id="source-security-title" className="flex items-center gap-2 font-medium">
        <ShieldAlertIcon aria-hidden className="size-4 text-destructive" />
        {t("source.title")}
      </h2>
      {held.length > 0 && (
        <div className="flex flex-col gap-2 text-sm">
          <p>{t("source.held", { count: held.length, signals: (info.signals ?? []).map(signal).join(", ") || "—" })}</p>
          {isOwner ? (
            <>
              <details className="rounded-lg border bg-background p-3">
                <summary className="cursor-pointer font-medium">{t("source.showHeld")}</summary>
                <ol className="mt-2 flex flex-col gap-2">
                  {held.map((chunk) => (
                    <li key={chunk.ordinal} className="flex flex-col gap-1">
                      <span className="text-xs text-muted-foreground">
                        {chunk.page ? t("source.page", { page: chunk.page }) : t("source.part", { part: chunk.ordinal + 1 })}
                      </span>
                      {/* Shown as plain text: it is never interpreted, only read. */}
                      <pre className="font-sans text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{chunk.content.slice(0, 2_000)}</pre>
                    </li>
                  ))}
                </ol>
              </details>
              <p className="text-muted-foreground">{t("source.releaseHelp")}</p>
              <div>
                <ReleaseButton workspace={workspace} source={source} />
              </div>
            </>
          ) : (
            <p className="text-muted-foreground">{t("source.askOwner")}</p>
          )}
        </div>
      )}
      {info.hidden_instructions && <p className="text-sm">{t("source.hidden")}</p>}
      {blocked.length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <p>{t("source.linksBlocked", { count: blocked.length })}</p>
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {blocked.slice(0, 10).map((link) => (
              <li key={link.url} className="[overflow-wrap:anywhere]">
                <span className="font-mono text-xs">{link.url}</span> · {link.reasons.map(reason).join(", ")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
