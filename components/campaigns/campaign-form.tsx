"use client";

import { LoaderCircleIcon, SparklesIcon } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CampaignMaterial } from "@/components/campaigns/campaign-material";
import { overriddenByCampaign } from "@/lib/facts/crosscheck";
import { ContentTypeFields } from "@/components/campaigns/content-type-fields";
import { KeyDetails } from "@/components/campaigns/key-details";
import { CharacterCount } from "@/components/forms/character-count";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { createCampaign, readCampaignSuggestion, requestCampaignSuggestion, type CampaignFormState } from "@/lib/campaigns/actions";
import type { CampaignFile, KeyDetail } from "@/lib/campaigns/queries";
import type { ContentType, Tone } from "@/lib/analytics/taxonomy";
import { CAMPAIGN_TEXT_LIMITS, canonicalLanguage, CHANNELS, CONTENT_LANGUAGES, DESIRED_ACTIONS, MAX_LANGUAGES, MAX_SOURCES, OBJECTIVES, type CampaignTextField, type Channel } from "@/lib/campaigns/model";
import { unreadableDetails } from "@/lib/facts/readable";
import { reach } from "@/lib/reach";
import { cn } from "cn";

export interface SourceOption {
  id: string;
  title: string;
  url: string | null;
  factCount: number;
}

const BUILT_IN: readonly string[] = CONTENT_LANGUAGES;

/** What a recommendation fills in: the person can change all of it. */
export interface CampaignPrefill {
  recommendation: string;
  subject: string;
  contentType: ContentType | null;
  tone: Tone | null;
  languages: string[] | null;
  channels: Channel[] | null;
  slots: string | null;
}

type Suggesting = "idle" | "working" | "done" | "failed";

export function CampaignForm({
  workspace,
  sources,
  leftOutOffers = 0,
  details = [],
  defaultLanguage,
  prefill = null,
  publicKey = "",
  files = [],
}: {
  workspace: string;
  /** The business files every campaign uses. */
  sources: SourceOption[];
  /** How many Library files new campaigns leave out because they look like an old offer. */
  leftOutOffers?: number;
  /** The facts of the workspace's business files, for the key details. */
  details?: KeyDetail[];
  defaultLanguage: string;
  prefill?: CampaignPrefill | null;
  publicKey?: string;
  /** Files this person already dropped for the new campaign (kept across a reload). */
  files?: CampaignFile[];
}) {
  const t = useTranslations("campaigns");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const locale = useLocale();
  const id = useId();
  const [chosen, setChosen] = useState<string[]>(
    prefill?.languages
      ? prefill.languages.filter((tag) => BUILT_IN.includes(tag))
      : BUILT_IN.includes(defaultLanguage)
        ? [defaultLanguage]
        : ["en"],
  );
  // A recommendation's language that is not a built-in choice goes in the field for other languages.
  const [others, setOthers] = useState(prefill?.languages?.filter((tag) => !BUILT_IN.includes(tag)).join(", ") ?? "");
  const [first, setFirst] = useState(chosen[0]!);
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "language" }), [locale]);
  const nameOf = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };

  // Every language the campaign will be written in, for the "write first in" choice.
  const all = [
    ...chosen,
    ...others
      .split(/[,\s]+/)
      .map(canonicalLanguage)
      .filter((tag): tag is string => tag !== null),
  ].filter((tag, i, list) => list.indexOf(tag) === i);
  const firstChoice = all.includes(first) ? first : all[0];

  // The material comes first: the AI fills in the rest from it. A campaign
  // always uses the business files and its own, never another campaign's.
  const [own, setOwn] = useState<{ files: CampaignFile[]; details: KeyDetail[]; busy: boolean }>({ files, details: [], busy: false });
  const ownReady = own.files.filter((file) => file.status === "ready").map((file) => file.id);
  const picked = [...ownReady, ...sources.map((source) => source.id)].slice(0, MAX_SOURCES);
  const [fields, setFields] = useState({
    name: "",
    audience: "",
    keyMessage: "",
    objectiveDetails: "",
    objective: "promotion",
    desiredAction: "learn_more",
    // Held here too, so a failed send never wipes what was typed.
    targetUrl: "",
    offer: "",
  });
  const set = (name: keyof typeof fields) => (event: { target: { value: string } }) =>
    setFields((current) => ({ ...current, [name]: event.target.value }));
  // The choices the person made themselves, which a suggestion never replaces.
  // A ref: the suggestion lands up to a minute after "Suggest" was pressed.
  const chosenByPerson = useRef(new Set<"objective" | "desiredAction">());
  const [suggesting, setSuggesting] = useState<Suggesting>("idle");
  const [keyFacts, setKeyFacts] = useState<string[]>([]);
  const [excludedFacts, setExcludedFacts] = useState<string[]>([]);
  const [excludedAttributes, setExcludedAttributes] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  // Values the person corrected in the key details, already saved.
  const [edited, setEdited] = useState<Record<string, string>>({});
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The campaign's own files beat the business files: the flyer's price is listed, the menu's is not.
  const overridden = useMemo(
    () =>
      overriddenByCampaign([
        ...own.details.map((detail) => ({ ...detail, own: true })),
        ...details.map((detail) => ({ ...detail, own: false })),
      ]),
    [details, own.details],
  );
  const chosenDetails = useMemo(
    () =>
      [...own.details, ...details.filter((detail) => !overridden.has(detail.id))]
        .map((detail) => ({
          ...detail,
          value: edited[detail.id] ?? detail.value,
          state: confirmed.includes(detail.id) ? ("confirmed" as const) : detail.state,
        })),
    [details, own.details, overridden, confirmed, edited],
  );
  // Details read badly from a file are neither listed nor used in the posts.
  const unreadable = useMemo(() => unreadableDetails(chosenDetails), [chosenDetails]);
  const readable = useMemo(() => chosenDetails.filter((detail) => !unreadable.has(detail.id)), [chosenDetails, unreadable]);
  // The same detail read from several files (a flyer as PDF and as image, a promo sheet) is listed once:
  // same kind and value (and, for prices, features and the rest, the same thing). The best-known copy
  // stands for all; switching it off leaves every copy out.
  const merged = useMemo(() => {
    const rank: Record<KeyDetail["state"], number> = { confirmed: 0, usable: 1, agreed: 2, check: 3 };
    const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}%$.]+/gu, " ").trim();
    const keyOf = (detail: KeyDetail) =>
      ["price", "feature", "other"].includes(detail.attribute) ? `${detail.attribute}|${norm(detail.value)}|${norm(detail.subject)}` : `${detail.attribute}|${norm(detail.value)}`;
    const best = new Map<string, KeyDetail>();
    const ids = new Map<string, string[]>();
    for (const detail of readable) {
      const key = keyOf(detail);
      ids.set(key, [...(ids.get(key) ?? []), detail.id]);
      const kept = best.get(key);
      if (!kept || rank[detail.state] < rank[kept.state]) best.set(key, detail);
    }
    const shown = readable.filter((detail) => best.get(keyOf(detail))?.id === detail.id);
    const members = new Map(shown.map((detail) => [detail.id, ids.get(keyOf(detail)) ?? [detail.id]]));
    const repOf = new Map(readable.map((detail) => [detail.id, best.get(keyOf(detail))?.id ?? detail.id]));
    return { shown, members, repOf };
  }, [readable]);
  const brief = useMemo(
    () => ({ name: fields.name, keyMessage: fields.keyMessage, objectiveDetails: fields.objectiveDetails, audience: fields.audience }),
    [fields.name, fields.keyMessage, fields.objectiveDetails, fields.audience],
  );
  // Only what the person switched off is left out. Details nobody could read
  // are not sent as left out: that would hide their values wherever they appear
  // (a readable file stating the same price, say). The server skips them itself.
  const leftOut = [...new Set(excludedFacts.flatMap((fact) => merged.members.get(fact) ?? [fact]))]
    .filter((fact) => readable.some((detail) => detail.id === fact))
    .slice(0, 500);

  async function suggest() {
    if (picked.length === 0) return;
    setSuggesting("working");
    const requested = await reach(() => requestCampaignSuggestion(workspace, picked));
    if (!requested?.id) {
      setSuggesting("failed");
      return;
    }
    // The answer usually takes a few seconds; the form stops waiting after a minute.
    for (let tries = 0; tries < 50 && alive.current; tries++) {
      await new Promise((resolve) => setTimeout(resolve, tries < 5 ? 800 : 1500));
      const result = await reach(() => readCampaignSuggestion(workspace, requested.id!));
      if (!result || result.status === "pending") continue;
      if (result.status === "failed") break;
      // Fills only what the person has not written or chosen themselves.
      const mine = chosenByPerson.current;
      setFields((current) => ({
        ...current,
        name: current.name || result.name || "",
        audience: current.audience || result.audience || "",
        keyMessage: current.keyMessage || result.keyMessage || "",
        objective:
          !mine.has("objective") && result.objective && (OBJECTIVES as readonly string[]).includes(result.objective)
            ? result.objective
            : current.objective,
        desiredAction:
          !mine.has("desiredAction") && result.desiredAction && (DESIRED_ACTIONS as readonly string[]).includes(result.desiredAction)
            ? result.desiredAction
            : current.desiredAction,
      }));
      setKeyFacts(result.keyFacts ?? []);
      setSuggesting("done");
      return;
    }
    if (alive.current) setSuggesting("failed");
  }

  const [state, action, pending] = useActionState(async (previous: CampaignFormState, formData: FormData) => {
    const result = await reach(() => createCampaign(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    return result;
  }, {});
  const form = useRef<HTMLFormElement>(null);
  const invalidField = state.error === "field" ? state.field : undefined;
  const invalid = (name: CampaignTextField) => (invalidField === name ? true : undefined);
  // The field the server named gets the focus, so the person sees what to fix.
  useEffect(() => {
    if (!invalidField) return;
    const element = form.current?.elements.namedItem(invalidField);
    if (element instanceof HTMLElement) element.focus();
  }, [state, invalidField]);
  const errorText = () => {
    if (state.error === "unexpected") return common("unexpectedError");
    if (state.error === "field" && state.field) {
      const field = t(`form.fields.${state.field}`);
      if (state.problem === "required") return t("form.errors.required", { field });
      if (state.problem === "tooLong") return t("form.errors.tooLong", { field, count: state.length ?? 0, max: state.max ?? 0 });
      if (state.problem === "link") return t("form.errors.link");
      return t("form.errors.fieldInvalid", { field });
    }
    return t(`form.errors.${state.error === "field" ? "invalid" : state.error!}`);
  };

  return (
    <form
      ref={form}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
      className="flex max-w-2xl flex-col gap-6"
    >
      <input type="hidden" name="workspace" value={workspace} />
      {prefill && (
        <Alert data-testid="from-recommendation">
          <AlertDescription>
            {t("form.fromRecommendation", { subject: prefill.subject })}
            {prefill.slots && ` ${t("form.suggestedSlots", { times: prefill.slots })}`}
          </AlertDescription>
          <input type="hidden" name="recommendation" value={prefill.recommendation} />
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <CampaignMaterial
          workspace={workspace}
          publicKey={publicKey}
          initial={files}
          onChange={(list, found, busy) => setOwn((current) => ({ files: list, details: found ?? current.details, busy }))}
          offer={fields.offer}
          onOffer={(offer) => setFields((current) => ({ ...current, offer }))}
          offerInvalid={invalidField === "offer"}
        />
        <p className="text-xs text-muted-foreground" data-testid="business-files">
          {sources.length > 0
            ? t("form.material.businessFiles", { count: sources.length })
            : leftOutOffers === 0 && t("form.material.noBusinessFiles")}
          {leftOutOffers > 0 && (
            <span data-testid="offer-files-left-out">
              {sources.length > 0 && " "}
              {t.rich("form.material.offersLeftOut", {
                count: leftOutOffers,
                library: (chunks) => (
                  <Link href={`/${workspace}/library`} className="underline underline-offset-3 hover:text-foreground">
                    {chunks}
                  </Link>
                ),
              })}
            </span>
          )}
        </p>
        {picked.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={suggest} disabled={picked.length === 0 || suggesting === "working"} data-testid="suggest">
              {suggesting === "working" ? (
                <LoaderCircleIcon aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <SparklesIcon aria-hidden className="size-4" />
              )}
              {suggesting === "working" ? t("form.suggesting") : t("form.suggest")}
            </Button>
            <span className="text-xs text-muted-foreground" role="status">
              {suggesting === "done" ? t("form.suggested") : suggesting === "failed" ? t("form.suggestFailed") : t("form.suggestHelp")}
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-name`}>{t("form.name")}</Label>
        <Input
          id={`${id}-name`}
          name="name"
          required
          maxLength={CAMPAIGN_TEXT_LIMITS.name.max}
          value={fields.name}
          onChange={set("name")}
          aria-invalid={invalid("name")}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-audience`}>{t("form.audience")}</Label>
        <Input
          id={`${id}-audience`}
          name="audience"
          required
          maxLength={CAMPAIGN_TEXT_LIMITS.audience.max}
          aria-describedby={`${id}-audience-help`}
          value={fields.audience}
          onChange={set("audience")}
          aria-invalid={invalid("audience")}
        />
        <p id={`${id}-audience-help`} className="text-xs text-muted-foreground">
          {t("form.audienceHelp")}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-objective`}>{t("form.objective")}</Label>
          <NativeSelect
            id={`${id}-objective`}
            name="objective"
            value={fields.objective}
            onChange={(event) => {
              chosenByPerson.current.add("objective");
              set("objective")(event);
            }}
          >
            {OBJECTIVES.map((objective) => (
              <option key={objective} value={objective}>
                {t(`form.objectives.${objective}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-action`}>{t("form.action")}</Label>
          <NativeSelect
            id={`${id}-action`}
            name="desiredAction"
            value={fields.desiredAction}
            onChange={(event) => {
              chosenByPerson.current.add("desiredAction");
              set("desiredAction")(event);
            }}
          >
            {DESIRED_ACTIONS.map((action) => (
              <option key={action} value={action}>
                {t(`form.actions.${action}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-details`}>{t("form.objectiveDetails")}</Label>
        <Textarea
          id={`${id}-details`}
          name="objectiveDetails"
          maxLength={CAMPAIGN_TEXT_LIMITS.objectiveDetails.max}
          rows={2}
          value={fields.objectiveDetails}
          onChange={set("objectiveDetails")}
          aria-invalid={invalid("objectiveDetails")}
          aria-describedby={`${id}-details-count`}
        />
        <CharacterCount id={`${id}-details-count`} value={fields.objectiveDetails} max={CAMPAIGN_TEXT_LIMITS.objectiveDetails.max} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-link`}>{t("form.link")}</Label>
        <Input
          id={`${id}-link`}
          name="targetUrl"
          type="url"
          inputMode="url"
          placeholder="https://"
          maxLength={CAMPAIGN_TEXT_LIMITS.targetUrl.max}
          aria-describedby={`${id}-link-help`}
          value={fields.targetUrl}
          onChange={set("targetUrl")}
          aria-invalid={invalid("targetUrl")}
        />
        <p id={`${id}-link-help`} className="text-xs text-muted-foreground">
          {t("form.linkHelp")}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-message`}>{t("form.keyMessage")}</Label>
        <Textarea
          id={`${id}-message`}
          name="keyMessage"
          maxLength={CAMPAIGN_TEXT_LIMITS.keyMessage.max}
          rows={2}
          value={fields.keyMessage}
          onChange={set("keyMessage")}
          aria-invalid={invalid("keyMessage")}
          aria-describedby={`${id}-message-count`}
        />
        <CharacterCount id={`${id}-message-count`} value={fields.keyMessage} max={CAMPAIGN_TEXT_LIMITS.keyMessage.max} />
      </div>

      <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-details-help`}>
        <legend className="mb-1 text-sm font-medium">{t("form.details.title")}</legend>
        <p id={`${id}-details-help`} className="text-xs text-muted-foreground">
          {t("form.details.help")}
        </p>
        <KeyDetails
          workspace={workspace}
          details={merged.shown}
          brief={brief}
          keyFacts={[...new Set(keyFacts.map((fact) => merged.repOf.get(fact) ?? fact))]}
          excludedFacts={excludedFacts}
          excludedAttributes={excludedAttributes}
          unreadable={unreadable.size}
          onExcludedFacts={setExcludedFacts}
          onExcludedAttributes={setExcludedAttributes}
          onConfirmed={(fact) => setConfirmed((current) => (current.includes(fact) ? current : [...current, fact]))}
          onEdited={(fact, value) => setEdited((current) => ({ ...current, [fact]: value }))}
        />
        {leftOut.map((fact) => (
          <input key={fact} type="hidden" name="excludedFacts" value={fact} />
        ))}
        {excludedAttributes.map((attribute) => (
          <input key={attribute} type="hidden" name="excludedAttributes" value={attribute} />
        ))}
      </fieldset>

      <ContentTypeFields defaultType={prefill?.contentType ?? null} defaultTone={prefill?.tone ?? null} />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("form.channels")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {CHANNELS.map((channel) => (
            <label key={channel} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="channels" value={channel} defaultChecked={prefill?.channels ? prefill.channels.includes(channel) : true} className="accent-primary" />
              {t(`channels.${channel}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-languages-help`}>
        <legend className="mb-1 text-sm font-medium">{t("form.languages")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {BUILT_IN.map((tag) => (
            <label key={tag} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="languages"
                value={tag}
                checked={chosen.includes(tag)}
                // Five at most: one more can be chosen only after one is removed.
                disabled={!chosen.includes(tag) && all.length >= MAX_LANGUAGES}
                onChange={(event) =>
                  setChosen((current) => (event.target.checked ? [...current, tag] : current.filter((other) => other !== tag)))
                }
                className="accent-primary"
              />
              {nameOf(tag)}
            </label>
          ))}
        </div>
        <p id={`${id}-languages-help`} className="text-xs text-muted-foreground">
          {t("form.languagesHelp")} {t("form.languagesLimit", { max: MAX_LANGUAGES })}
        </p>
        {all.length >= MAX_LANGUAGES && (
          <p
            className={cn("text-xs", all.length > MAX_LANGUAGES ? "text-destructive" : "text-muted-foreground")}
            role="status"
            data-testid="languages-full"
          >
            {all.length > MAX_LANGUAGES
              ? t("form.languagesOver", { count: all.length, over: all.length - MAX_LANGUAGES, max: MAX_LANGUAGES })
              : t("form.languagesFull", { count: all.length })}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-others`}>{t("form.otherLanguages")}</Label>
            <Input id={`${id}-others`} name="otherLanguages" value={others} onChange={(event) => setOthers(event.target.value)} placeholder="pt-BR, fr" />
          </div>
          {all.length > 1 && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-first`}>{t("form.firstLanguage")}</Label>
              <NativeSelect id={`${id}-first`} name="firstLanguage" value={firstChoice} onChange={(event) => setFirst(event.target.value)}>
                {all.slice(0, MAX_LANGUAGES).map((tag) => (
                  <option key={tag} value={tag}>
                    {nameOf(tag)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
        </div>
      </fieldset>



      {state.error && (
        <Alert variant="destructive" data-testid="campaign-form-error">
          <AlertDescription>{errorText()}</AlertDescription>
        </Alert>
      )}
      {/* Writing is never locked: a kept price or date nobody confirmed shows in the posts as a detail to confirm. */}
      {/* The campaign's own files are read before it is written, or the posts would miss them. */}
      {own.busy && (
        <p className="text-xs text-muted-foreground" role="status" data-testid="material-reading">
          {t("form.material.waiting")}
        </p>
      )}
      <Button type="submit" className="self-start" disabled={pending || all.length === 0 || own.busy}>
        {pending ? common("loading") : t("form.submit")}
      </Button>
    </form>
  );
}
