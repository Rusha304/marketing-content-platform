import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { CampaignViews } from "@/components/campaigns/campaign-views";
import { CopyText } from "@/components/campaigns/copy-text";
import { buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import type { Formality } from "@/lib/ai/schemas";
import { factForms, measurePost, type ComparedPost } from "@/lib/campaigns/compare";
import { CHANNELS, type Channel } from "@/lib/campaigns/model";
import { getLanguageComparison } from "@/lib/campaigns/queries";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import { getWorkspace } from "@/lib/workspaces/queries";
import { cn } from "cn";

/** At most this many languages side by side; more would not leave a readable column each. */
const MAX_COLUMNS = 3;

type Note = { aspect: string; note?: string; template?: string };

/** The stored notes, keeping only entries of the expected shape. */
function notesOf(value: unknown): Note[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Note =>
      !!item &&
      typeof item === "object" &&
      typeof (item as Note).aspect === "string" &&
      (typeof (item as Note).note === "string" || typeof (item as Note).template === "string"),
  );
}

/**
 * A campaign's languages side by side for one channel: each language's copy,
 * what can be measured in it, how each wrote the same facts, and the notes on
 * why it was written that way. Choices live in the address, so a comparison
 * can be shared.
 */
export default async function CampaignLanguagesPage({ params, searchParams }: PageProps<"/[workspace]/campaigns/[campaign]/languages">) {
  const { workspace: workspaceId, campaign: campaignId } = await params;
  const query = await searchParams;
  const workspace = await getWorkspace(workspaceId);
  const [{ campaign, posts, notes, facts }, t, locale] = await Promise.all([
    getLanguageComparison(workspace.id, campaignId),
    getTranslations("campaigns"),
    getLocale(),
  ]);
  const names = new Intl.DisplayNames([locale], { type: "language" });
  const nameOf = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };
  // Each language once, however often the address names it.
  const picked = [...new Set(([] as string[]).concat(query.languages ?? []))].filter((tag) => campaign.languages.includes(tag));
  const languages = (picked.length >= 2 ? picked : campaign.languages).slice(0, MAX_COLUMNS);
  const channel: Channel = CHANNELS.find((value) => value === query.channel && campaign.channels.includes(value)) ?? campaign.channels[0]!;
  const shown = posts.filter((post) => post.channel === channel && languages.includes(post.language)) satisfies ComparedPost[];
  const forms = factForms(facts, shown, languages);
  const base = `/${workspace.id}/campaigns/${campaign.id}`;
  const formality = (level: Formality) => t(`languages.formality.${level}`);
  // A template names offline copy kept in both interface languages; a model's note is its own English text.
  const templateKey = (note: Note) => (note.template ? (`languages.notes.${note.template}` as "languages.notes.en.tone") : null);
  const translated = (note: Note) => {
    const key = templateKey(note);
    return key !== null && t.has(key);
  };
  const noteText = (note: Note) => (translated(note) ? t(templateKey(note)!) : (note.note ?? ""));
  const aspectName = (aspect: string) => {
    const key = `languages.aspects.${aspect}` as "languages.aspects.tone";
    return t.has(key) ? t(key) : aspect;
  };
  const columns = cn("grid gap-4", languages.length >= 3 ? "lg:grid-cols-3" : "md:grid-cols-2");

  return (
    <>
      <Link href={base} className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon aria-hidden className="size-4" />
        {campaign.name}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-medium tracking-tight">{t("languages.title")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">{t("languages.description")}</p>
      </div>
      <CampaignViews workspace={workspace.id} campaign={campaign.id} current="languages" />

      {campaign.languages.length < 2 ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{t("languages.onlyOne")}</p>
      ) : (
        <>
          <form method="get" className="flex flex-wrap items-end gap-4 rounded-xl border bg-card p-4" data-testid="compare-picker">
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">{t("languages.pick")}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {campaign.languages.map((tag) => (
                  <label key={tag} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="languages" value={tag} defaultChecked={languages.includes(tag)} className="accent-primary" />
                    {nameOf(tag)}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t("languages.pickHelp")}</p>
            </fieldset>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">{t("languages.channel")}</span>
              <NativeSelect name="channel" defaultValue={channel} className="w-44">
                {campaign.channels.map((value) => (
                  <option key={value} value={value}>
                    {t(`channels.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("languages.compare")}
            </button>
          </form>

          <div className={columns} data-testid="compare-columns">
            {languages.map((language) => {
              const post = shown.find((p) => p.language === language);
              const note = notes.find((row) => row.language === language);
              const measures = post ? measurePost(post, CHANNEL_LIMITS[channel]) : null;
              return (
                <section
                  key={language}
                  aria-labelledby={`compare-${language}`}
                  className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4"
                  data-testid="compare-column"
                  data-language={language}
                >
                  <h2 id={`compare-${language}`} className="text-lg font-medium">
                    {nameOf(language)}
                  </h2>
                  {post ? (
                    <div lang={language} className="flex flex-col gap-2 text-sm leading-relaxed">
                      <CopyText text={post.headline} className="font-medium [overflow-wrap:anywhere]" />
                      <CopyText text={post.caption} className="whitespace-pre-line [overflow-wrap:anywhere]" testId="compare-caption" />
                      {post.hashtags.length > 0 && (
                        <p className="text-muted-foreground [overflow-wrap:anywhere]">{post.hashtags.map((tag) => `#${tag}`).join(" ")}</p>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("languages.noPost")}</p>
                  )}
                  {measures && (
                    <div className="flex flex-col gap-2 border-t pt-3">
                      <h3 className="text-sm font-medium">{t("languages.measures.title")}</h3>
                      <ul className="flex flex-col gap-1 text-sm tabular-nums" data-testid="compare-measures">
                        <li className={cn(measures.length > measures.max && "text-destructive")}>
                          {t("languages.measures.length", { length: measures.length, max: measures.max })}
                          {measures.length > measures.max && ` · ${t("languages.measures.overLimit")}`}
                        </li>
                        <li>{t("languages.measures.sentences", { count: measures.sentences })}</li>
                        <li>{t("languages.measures.emoji", { count: measures.emoji })}</li>
                        <li>{t("languages.measures.hashtags", { count: measures.hashtags })}</li>
                        <li data-testid="compare-register" data-level={measures.formality.level}>
                          {t("languages.measures.register", { level: formality(measures.formality.level) })}
                          {measures.formality.signals.length > 0 && (
                            <span className="text-muted-foreground">
                              {" · "}
                              {t("languages.measures.registerFrom")}{" "}
                              <span lang={language}>{measures.formality.signals.join(", ")}</span>
                            </span>
                          )}
                        </li>
                      </ul>
                    </div>
                  )}
                  <div className="flex flex-col gap-2 border-t pt-3" data-testid="compare-why">
                    <h3 className="text-sm font-medium">{t("languages.why.title")}</h3>
                    {note ? (
                      <>
                        <p className="text-sm text-muted-foreground">{t("languages.why.written", { level: formality(note.formality) })}</p>
                        <dl className="flex flex-col gap-2 text-sm">
                          {notesOf(note.notes).map((item, i) => (
                            <div key={i}>
                              <dt className="font-medium">{aspectName(item.aspect)}</dt>
                              <dd className="text-muted-foreground" lang={translated(item) ? undefined : "en"}>
                                {noteText(item)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        {notesOf(note.notes).some((item) => !translated(item)) && (
                          <p className="text-xs text-muted-foreground">{t("languages.why.byModel")}</p>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t("languages.why.none")}</p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>

          {forms.length > 0 && (
            <section aria-labelledby="fact-forms-title" className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <h2 id="fact-forms-title" className="text-lg font-medium">
                  {t("languages.facts.title")}
                </h2>
                <p className="max-w-2xl text-sm text-muted-foreground">{t("languages.facts.description")}</p>
              </div>
              {/* Focusable, so the table can be scrolled sideways from the keyboard on a phone. */}
              <div
                role="region"
                aria-labelledby="fact-forms-title"
                tabIndex={0}
                className="overflow-x-auto rounded-xl border bg-card outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <table className="w-full min-w-[32rem] text-sm" data-testid="fact-forms">
                  <caption className="sr-only">{t("languages.facts.title")}</caption>
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th scope="col" className="px-3 py-2.5 font-medium">{t("languages.facts.fact")}</th>
                      {languages.map((language) => (
                        <th key={language} scope="col" className="px-3 py-2.5 font-medium">
                          {nameOf(language)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {forms.map(({ fact, forms: written }) => (
                      <tr key={fact.id} className="align-top" data-testid="fact-form-row">
                        <th scope="row" className="px-3 py-2.5 text-left font-normal">
                          <span className="font-medium">{fact.subject}</span>
                          <span className="block text-xs text-muted-foreground">{fact.valueText}</span>
                        </th>
                        {languages.map((language) => (
                          <td key={language} className="px-3 py-2.5 tabular-nums break-words" lang={written[language] ? language : undefined}>
                            {written[language] ?? <span className="text-muted-foreground">{t("languages.facts.none")}</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
