"use client";

import { useFormatter, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useSceneImages } from "@/components/design/use-scene-images";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { readBrandAgain, saveBrandKit, type BrandState } from "@/lib/brand/actions";
import type { BrandSuggestion } from "@/lib/brand/queries";
import { reach } from "@/lib/reach";
import {
  COLOR_ROLES,
  VOICE_NOTES_MAX,
  type BrandColors,
  type BrandFonts,
  type ColorRole,
} from "@/lib/brand/defaults";
import { bestTextOn, contrastRatio, MIN_TEXT_CONTRAST, normalizeHex } from "@/lib/design/color";
import { BRAND_FONTS, brandFont, fontStack, type FontKey } from "@/lib/design/fonts";
import { brandSampleScene } from "@/lib/design/sample";
import type { Ratio } from "@/lib/design/scene";
import { cn } from "cn";

/**
 * How long the page waits for a new reading. A reading takes seconds to a
 * minute or two; one that failed, or was already queued, never writes a new
 * one, and the button must not stay stuck on "Reading…".
 */
const READING_WAIT_MS = 3 * 60_000;

/** The sample has no photo; one object, so the image loader sees no change between renders. */
const NO_PHOTOS: Record<string, string> = {};

const RATIO_NAMES: { ratio: Ratio; name: "square" | "portrait" | "landscape" | "story" }[] = [
  { ratio: "1:1", name: "square" },
  { ratio: "4:5", name: "portrait" },
  { ratio: "1.91:1", name: "landscape" },
  { ratio: "9:16", name: "story" },
];

export function BrandEditor({
  workspace,
  canEdit,
  colors: savedColors,
  fonts: savedFonts,
  voiceNotes,
  logoUrl,
  logoPanel,
  suggestion = null,
  canAskAi = false,
}: {
  workspace: string;
  canEdit: boolean;
  colors: BrandColors;
  fonts: BrandFonts;
  voiceNotes: string;
  logoUrl: string | null;
  logoPanel: React.ReactNode;
  /** What the AI read off the brand, to offer as a starting point. */
  suggestion?: BrandSuggestion | null;
  /** Whether this person may ask the AI to read the brand again (owners and editors). */
  canAskAi?: boolean;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const [state, action, pending] = useActionState(async (previous: BrandState, formData: FormData) => {
    const result = await reach(() => saveBrandKit(previous, formData));
    if (!result) {
      toast.error(t("library.fileErrors.network"));
      return previous;
    }
    if (result.ok) toast.success(t("brand.saved"));
    return result;
  }, {});
  const [colorText, setColorText] = useState<Record<ColorRole, string>>(savedColors);
  const [fonts, setFonts] = useState<BrandFonts>(savedFonts);
  const [notes, setNotes] = useState(voiceNotes);
  const [ratio, setRatio] = useState<Ratio>("1:1");
  const id = useId();

  // What the preview shows: each colour as typed, or the saved one while the
  // typed code is not a colour yet.
  const colors = useMemo(
    () => Object.fromEntries(COLOR_ROLES.map((role) => [role, normalizeHex(colorText[role]) ?? savedColors[role]])) as BrandColors,
    [colorText, savedColors],
  );
  // Every text colour the sample draws, on what it is drawn on.
  const contrasts = [
    { pair: "text", ratio: contrastRatio(colors.text, colors.background) },
    { pair: "secondary", ratio: contrastRatio(colors.secondary, colors.background) },
    { pair: "button", ratio: contrastRatio(bestTextOn(colors.accent, ["#ffffff", colors.text]), colors.accent) },
  ] as const;
  // Kept between renders: the canvas fits the scene again whenever it changes.
  const scene = useMemo(
    () =>
      brandSampleScene(
        { colors, fonts, hasLogo: Boolean(logoUrl) },
        { headline: t("brand.sample.headline"), subhead: t("brand.sample.subhead"), cta: t("brand.sample.cta") },
        ratio,
      ),
    [colors, fonts, logoUrl, t, ratio],
  );
  const sampleImages = useSceneImages(NO_PHOTOS, logoUrl);

  // A reading asked for: the reading shown when the button was pressed, so a
  // newer one is told apart by its time stamp alone (no clock comparison).
  const [request, setRequest] = useState<{ before: string | null } | null>(null);
  const [, ask, asking] = useActionState(async (previous: BrandState, formData: FormData) => {
    const before = suggestion?.updatedAt ?? null;
    const result = await reach(() => readBrandAgain(previous, formData));
    if (result?.ok) {
      toast.success(t("brand.ai.asked"));
      setRequest({ before });
    } else toast.error(t("common.unexpectedError"));
    return result ?? previous;
  }, {});
  // Waiting until the page shows a newer reading than the one there when asked.
  const reading = request !== null && (suggestion?.updatedAt ?? null) === request.before;
  useEffect(() => {
    if (!request) return;
    // Gives up waiting, so the button can be pressed again.
    const timer = setTimeout(() => setRequest(null), READING_WAIT_MS);
    return () => clearTimeout(timer);
  }, [request]);

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-8">
        {logoPanel}

        <section aria-labelledby={`${id}-ai`} className="flex flex-col gap-3 rounded-lg border p-4" data-testid="brand-ai">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id={`${id}-ai`} className="flex-1 text-lg font-medium">
              {t("brand.ai.title")}
            </h2>
            {canAskAi && (
              <form action={ask}>
                <input type="hidden" name="workspace" value={workspace} />
                <Button type="submit" variant="outline" size="sm" disabled={asking || reading} data-testid="read-brand-again">
                  {asking || reading ? t("brand.ai.reading") : t("brand.ai.readAgain")}
                </Button>
              </form>
            )}
          </div>
          {/* The reading is written by a background job: look again until it is in. */}
          <AutoRefresh active={reading} />
          {suggestion ? (
            <>
              <p className="text-sm text-muted-foreground">{t("brand.ai.help")}</p>
              <div className="flex flex-wrap items-center gap-2" aria-label={t("brand.ai.palette")}>
                {COLOR_ROLES.map((role) => (
                  <span key={role} className="flex items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1 text-xs">
                    <span aria-hidden className="size-4 rounded-full border" style={{ background: suggestion.palette[role] }} />
                    {t(`brand.colors.roles.${role}`)}
                  </span>
                ))}
              </div>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[7rem_1fr]">
                {suggestion.pairing && (
                  <>
                    <dt className="text-muted-foreground">{t("brand.ai.fonts")}</dt>
                    <dd>{t(`brand.ai.pairings.${suggestion.pairing as "editorial"}`)}</dd>
                  </>
                )}
                {suggestion.mood.length > 0 && (
                  <>
                    <dt className="text-muted-foreground">{t("brand.ai.mood")}</dt>
                    <dd>{suggestion.mood.join(", ")}</dd>
                  </>
                )}
                {suggestion.imagery && (
                  <>
                    <dt className="text-muted-foreground">{t("brand.ai.imagery")}</dt>
                    <dd>{suggestion.imagery}</dd>
                  </>
                )}
                {suggestion.notes && (
                  <>
                    <dt className="text-muted-foreground">{t("brand.ai.notes")}</dt>
                    <dd>{suggestion.notes}</dd>
                  </>
                )}
              </dl>
              {canEdit && (
                <Button
                  type="button"
                  size="sm"
                  className="self-start"
                  onClick={() => {
                    setColorText(suggestion.palette as Record<ColorRole, string>);
                    if (suggestion.fonts) setFonts(suggestion.fonts as BrandFonts);
                    toast.message(t("brand.ai.applied"));
                  }}
                  data-testid="use-ai-brand"
                >
                  {t("brand.ai.use")}
                </Button>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t("brand.ai.none")}</p>
          )}
        </section>

        <form
          // Submitted by hand: a form action makes React reset the form
          // afterwards, which puts controlled selects back on their first option.
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => action(data));
          }}
          className="flex flex-col gap-8"
        >
          <input type="hidden" name="workspace" value={workspace} />
          <fieldset disabled={!canEdit || pending} className="flex min-w-0 flex-col gap-8">
            <section aria-labelledby={`${id}-colors`} className="flex flex-col gap-4">
              <h2 id={`${id}-colors`} className="text-lg font-medium">
                {t("brand.colors.title")}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {COLOR_ROLES.map((role) => (
                  <ColorField
                    key={role}
                    role={role}
                    text={colorText[role]}
                    value={colors[role]}
                    onChange={(text) => setColorText((current) => ({ ...current, [role]: text }))}
                  />
                ))}
              </div>
              <div className="flex flex-col gap-1 text-sm" data-testid="contrast-note">
                <p className="font-medium">{t("brand.contrast.title")}</p>
                <ul className="flex flex-col gap-0.5">
                  {contrasts.map(({ pair, ratio: value }) => {
                    const low = value < MIN_TEXT_CONTRAST;
                    return (
                      <li
                        key={pair}
                        data-low={low || undefined}
                        className={low ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground"}
                      >
                        {t("brand.contrast.line", {
                          pair: t(`brand.contrast.${pair}`),
                          // Rounded down, so a ratio just under 4.5 never reads as 4.5.
                          ratio: format.number(Math.floor(value * 10) / 10, { maximumFractionDigits: 1 }),
                        })}
                        {low && ` · ${t("brand.contrast.low")}`}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>

            <section aria-labelledby={`${id}-fonts`} className="flex flex-col gap-4">
              <h2 id={`${id}-fonts`} className="text-lg font-medium">
                {t("brand.fonts.title")}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <FontField
                  name="font-heading"
                  label={t("brand.fonts.heading")}
                  value={fonts.heading}
                  forBody={false}
                  onChange={(heading) => setFonts((current) => ({ ...current, heading }))}
                />
                <FontField
                  name="font-body"
                  label={t("brand.fonts.body")}
                  value={fonts.body}
                  forBody
                  onChange={(body) => setFonts((current) => ({ ...current, body }))}
                />
              </div>
            </section>

            <section aria-labelledby={`${id}-voice`} className="flex flex-col gap-2">
              <h2 id={`${id}-voice`} className="text-lg font-medium">
                {t("brand.voice.title")}
              </h2>
              <Label htmlFor={`${id}-notes`}>{t("brand.voice.label")}</Label>
              <p id={`${id}-notes-help`} className="text-sm text-muted-foreground">
                {t("brand.voice.help")}
              </p>
              <Textarea
                id={`${id}-notes`}
                name="voice_notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={VOICE_NOTES_MAX}
                placeholder={t("brand.voice.placeholder")}
                aria-describedby={`${id}-notes-help ${id}-notes-count`}
                rows={4}
              />
              <p id={`${id}-notes-count`} className="text-xs text-muted-foreground tabular-nums">
                {t("brand.voice.count", { count: notes.length, max: VOICE_NOTES_MAX })}
              </p>
            </section>

            {state.error && (
              <Alert variant="destructive">
                <AlertDescription>
                  {state.error === "invalid"
                    ? t("brand.errors.invalid")
                    : state.error === "notAllowed"
                      ? t("brand.errors.notAllowed")
                      : t("common.unexpectedError")}
                </AlertDescription>
              </Alert>
            )}
            {canEdit && (
              <Button type="submit" className="self-start">
                {pending ? t("common.loading") : t("common.save")}
              </Button>
            )}
          </fieldset>
        </form>
      </div>

      <aside aria-labelledby={`${id}-preview`} className="flex flex-col gap-3 lg:sticky lg:top-6 lg:self-start">
        <div className="flex flex-col gap-1">
          <h2 id={`${id}-preview`} className="text-lg font-medium">
            {t("brand.preview.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("brand.preview.help")}</p>
        </div>
        <div role="group" aria-label={t("brand.preview.ratios")} className="flex flex-wrap gap-1">
          {RATIO_NAMES.map((option) => (
            <Button
              key={option.ratio}
              type="button"
              size="xs"
              variant={ratio === option.ratio ? "default" : "outline"}
              aria-pressed={ratio === option.ratio}
              onClick={() => setRatio(option.ratio)}
            >
              {t(`brand.preview.ratioNames.${option.name}`)}
            </Button>
          ))}
        </div>
        <div className={cn("w-full overflow-hidden rounded-lg border", ratio === "9:16" && "mx-auto max-w-56")}>
          <SceneCanvas
            scene={scene}
            images={sampleImages.images}
            loading={sampleImages.loading}
            label={t("brand.preview.label", { headline: t("brand.sample.headline") })}
          />
        </div>
      </aside>
    </div>
  );
}

function ColorField({
  role,
  text,
  value,
  onChange,
}: {
  role: ColorRole;
  text: string;
  value: string;
  onChange: (text: string) => void;
}) {
  const t = useTranslations("brand.colors");
  const id = useId();
  const invalid = normalizeHex(text) === null;
  const name = t(`roles.${role}`);
  return (
    <div className="flex items-start gap-3">
      <input
        type="color"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={t("picker", { role: name })}
        className="mt-6 size-9 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5 disabled:cursor-not-allowed"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Label htmlFor={id}>{name}</Label>
        <Input
          id={id}
          name={`color-${role}`}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => {
            const hex = normalizeHex(text);
            if (hex) onChange(hex);
          }}
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-help`}
          spellCheck={false}
          autoComplete="off"
          maxLength={7}
          className="w-32 font-mono"
        />
        <p id={`${id}-help`} className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}>
          {invalid ? t("invalid") : t(`help.${role}`)}
        </p>
      </div>
    </div>
  );
}

function FontField({
  name,
  label,
  value,
  forBody,
  onChange,
}: {
  name: string;
  label: string;
  value: FontKey;
  forBody: boolean;
  onChange: (key: FontKey) => void;
}) {
  const t = useTranslations("brand.fonts");
  const id = useId();
  const options = BRAND_FONTS.filter((font) => !forBody || font.body);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} name={name} value={value} onChange={(event) => onChange(event.target.value as FontKey)}>
        {options.map((font) => (
          <option key={font.key} value={font.key}>
            {`${font.family} · ${t(`categories.${font.category}`)}`}
          </option>
        ))}
      </NativeSelect>
      <p
        aria-hidden
        className="truncate text-lg"
        style={{ fontFamily: fontStack(value), fontWeight: forBody ? 400 : brandFont(value).weights.at(-1) }}
        data-testid={`${name}-sample`}
      >
        {t("sample")}
      </p>
    </div>
  );
}
