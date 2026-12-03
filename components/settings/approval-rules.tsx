"use client";

import { Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { deleteApprovalRule, saveApprovalRule, type RuleActionResult } from "@/lib/approvals/actions";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { OBJECTIVES, PRESETS, type ApprovalRule, type RuleMatch } from "@/lib/approvals/model";
import { CHANNELS } from "@/lib/campaigns/model";
import { reach } from "@/lib/reach";
import { SIGNALS } from "@/lib/review/signals";

/** The rules owners set; everyone else sees them read-only. */
export function ApprovalRules({ workspace, rules, canEdit }: { workspace: string; rules: ApprovalRule[]; canEdit: boolean }) {
  const t = useTranslations("approvals");
  const channels = useTranslations("campaigns.channels");
  const objectives = useTranslations("campaigns.form.objectives");
  const types = useTranslations("contentTypes.types");
  const common = useTranslations("common");
  const [pending, start] = useTransition();

  const report = (result: RuleActionResult | null, done: string) => {
    if (result?.ok) toast.success(done);
    else if (result && !result.ok && result.error !== "unexpected") toast.error(t(`errors.${result.error}`));
    else toast.error(common("unexpectedError"));
  };
  const describe = (match: RuleMatch) => {
    const parts: string[] = [];
    if (match.signals) parts.push(t("when.signals", { list: match.signals.map((signal) => t(`signals.${signal}`)).join(", ") }));
    if (match.channels) parts.push(t("when.channels", { list: match.channels.map((channel) => channels(channel)).join(", ") }));
    if (match.objectives) parts.push(t("when.objectives", { list: match.objectives.map((objective) => objectives(objective)).join(", ") }));
    if (match.languages) parts.push(t("when.languages", { list: match.languages.join(", ") }));
    if (match.content_types) parts.push(t("when.contentTypes", { list: match.content_types.map((type) => types(type)).join(", ") }));
    return parts.length ? parts.join(t("and")) : t("when.every");
  };

  return (
    <div className="flex flex-col gap-6">
      {rules.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground" data-testid="rules-empty">
          {t("empty")}
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card" data-testid="approval-rules">
          {rules.map((rule) => (
            <li key={rule.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="approval-rule-row">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium">{rule.name}</span>
                <span className="text-sm text-muted-foreground">
                  {describe(rule.match)}
                  {" · "}
                  {rule.ownersOnly ? t("who.owners") : t("who.ownersOrReviewers")}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{t("matching", { count: rule.matching })}</span>
              </div>
              {canEdit && (
                <div className="flex items-center gap-2">
                  <Switch
                    checked={rule.enabled}
                    aria-label={t("enabledFor", { name: rule.name })}
                    disabled={pending}
                    onCheckedChange={(enabled) =>
                      start(async () =>
                        report(
                          await reach(() => saveApprovalRule({ workspace, rule: rule.id, name: rule.name, enabled, match: rule.match, ownersOnly: rule.ownersOnly })),
                          enabled ? t("done.enabled") : t("done.disabled"),
                        ),
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("delete", { name: rule.name })}
                    disabled={pending}
                    onClick={() => {
                      if (!window.confirm(t("deleteConfirm", { name: rule.name }))) return;
                      start(async () => report(await reach(() => deleteApprovalRule({ workspace, rule: rule.id })), t("done.deleted")));
                    }}
                  >
                    <Trash2Icon aria-hidden />
                  </Button>
                </div>
              )}
              {!canEdit && <span className="text-sm text-muted-foreground">{rule.enabled ? t("on") : t("off")}</span>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && <RuleForm workspace={workspace} onSaved={report} pending={pending} start={start} />}
    </div>
  );
}

function RuleForm({
  workspace,
  onSaved,
  pending,
  start,
}: {
  workspace: string;
  onSaved: (result: RuleActionResult | null, done: string) => void;
  pending: boolean;
  start: (action: () => Promise<void>) => void;
}) {
  const t = useTranslations("approvals");
  const channels = useTranslations("campaigns.channels");
  const objectives = useTranslations("campaigns.form.objectives");
  const types = useTranslations("contentTypes.types");
  const id = useId();
  const [name, setName] = useState("");
  const [match, setMatch] = useState<RuleMatch>({});
  const [languages, setLanguages] = useState("");
  const [ownersOnly, setOwnersOnly] = useState(true);

  const toggle = <K extends "signals" | "channels" | "objectives" | "content_types">(key: K, value: NonNullable<RuleMatch[K]>[number]) =>
    setMatch((current) => {
      const list = new Set<string>((current[key] as string[] | undefined) ?? []);
      if (list.has(value)) list.delete(value);
      else list.add(value);
      const next = { ...current, [key]: [...list] };
      if (list.size === 0) delete next[key];
      return next;
    });
  const preset = (key: (typeof PRESETS)[number]["key"]) => {
    const found = PRESETS.find((item) => item.key === key)!;
    setMatch(found.match);
    setName(t(`presets.${key}`));
    setOwnersOnly(true);
  };
  const submit = () => {
    const tags = languages.split(/[\s,]+/).map((tag) => tag.trim()).filter(Boolean);
    const conditions: RuleMatch = { ...match, ...(tags.length ? { languages: tags } : {}) };
    start(async () => {
      const result = await reach(() => saveApprovalRule({ workspace, rule: null, name, enabled: true, match: conditions, ownersOnly }));
      onSaved(result, t("done.saved"));
      if (result?.ok) {
        setName("");
        setMatch({});
        setLanguages("");
      }
    });
  };
  const box = "flex items-center gap-2 text-sm";

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex flex-col gap-5 rounded-xl border bg-card p-5"
      aria-labelledby={`${id}-title`}
    >
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="font-medium">
          {t("form.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("form.help")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((item) => (
          <Button key={item.key} type="button" variant="outline" size="sm" onClick={() => preset(item.key)}>
            {t(`presets.${item.key}`)}
          </Button>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-name`}>{t("form.name")}</Label>
        <Input id={`${id}-name`} value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("form.signals")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {SIGNALS.map((signal) => (
            <label key={signal} className={box}>
              <input type="checkbox" className="accent-primary" checked={match.signals?.includes(signal) ?? false} onChange={() => toggle("signals", signal)} />
              {t(`signals.${signal}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("form.channels")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {CHANNELS.map((channel) => (
            <label key={channel} className={box}>
              <input type="checkbox" className="accent-primary" checked={match.channels?.includes(channel) ?? false} onChange={() => toggle("channels", channel)} />
              {channels(channel)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("form.objectives")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {OBJECTIVES.map((objective) => (
            <label key={objective} className={box}>
              <input type="checkbox" className="accent-primary" checked={match.objectives?.includes(objective) ?? false} onChange={() => toggle("objectives", objective)} />
              {objectives(objective)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("form.contentTypes")}</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {CONTENT_TYPES.map((type) => (
            <label key={type} className={box}>
              <input type="checkbox" className="accent-primary" checked={match.content_types?.includes(type) ?? false} onChange={() => toggle("content_types", type)} />
              {types(type)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-languages`}>{t("form.languages")}</Label>
        <Input id={`${id}-languages`} value={languages} onChange={(event) => setLanguages(event.target.value)} placeholder="ko, ja" />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("form.who")}</legend>
        <label className={box}>
          <input type="radio" name={`${id}-who`} className="accent-primary" checked={ownersOnly} onChange={() => setOwnersOnly(true)} />
          {t("who.owners")}
        </label>
        <label className={box}>
          <input type="radio" name={`${id}-who`} className="accent-primary" checked={!ownersOnly} onChange={() => setOwnersOnly(false)} />
          {t("who.ownersOrReviewers")}
        </label>
      </fieldset>
      <div>
        <Button type="submit" disabled={pending || !name.trim()}>
          {t("form.save")}
        </Button>
      </div>
    </form>
  );
}
