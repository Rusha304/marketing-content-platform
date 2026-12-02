"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import type { CalendarItem } from "@/components/calendar/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { reschedule, type RescheduleResult } from "@/lib/calendar/actions";
import { parseLocalDate, parseLocalTime, zonedToUtc } from "@/lib/calendar/time";
import { reach } from "@/lib/reach";

/** The words for a failed move; shared with dropping on the grid. */
export function useMoveError() {
  const t = useTranslations("calendar.move.errors");
  const common = useTranslations("common");
  return (result: RescheduleResult | null) =>
    result?.error && result.error !== "unexpected" ? t(result.error) : common("unexpectedError");
}

/**
 * The keyboard way to move a post: a date and a time in the workspace's zone.
 * A native modal dialog keeps focus inside, closes on Escape and gives focus
 * back to the button that opened it.
 */
export function MoveDialog({
  item,
  workspace,
  timezone,
  onClose,
  onMoved,
}: {
  item: CalendarItem;
  workspace: string;
  timezone: string;
  onClose: () => void;
  onMoved: (at: Date) => void;
}) {
  const t = useTranslations("calendar");
  const channels = useTranslations("campaigns.channels");
  const errorText = useMoveError();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [date, setDate] = useState(item.dateKey);
  const [time, setTime] = useState(item.localTime);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const day = parseLocalDate(date);
    const clock = parseLocalTime(time);
    if (!day || !clock) return setError(t("move.errors.invalid"));
    const at = zonedToUtc({ ...day, ...clock }, timezone);
    if (at.getTime() <= Date.now()) return setError(t("move.errors.inThePast"));
    setError(null);
    startTransition(async () => {
      const result = await reach(() => reschedule({ workspace, scheduled: item.id, at: at.toISOString() }));
      if (result?.ok) {
        onMoved(at);
        dialog.current?.close();
      } else {
        setError(errorText(result));
      }
    });
  };

  const describedBy = error ? `${id}-error` : undefined;
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      className="m-auto w-[min(24rem,calc(100vw-2rem))] rounded-lg border bg-background p-4 text-foreground shadow-lg backdrop:bg-black/40"
      data-testid="move-dialog"
    >
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          {t("move.title")}
        </h2>
        <p id={`${id}-body`} className="text-sm text-muted-foreground">
          {t("move.body", { account: item.account, channel: channels(item.channel), timezone })}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${id}-date`}>{t("move.date")}</Label>
            <Input
              id={`${id}-date`}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${id}-time`}>{t("move.time")}</Label>
            <Input
              id={`${id}-time`}
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy}
            />
          </div>
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>
            {t("move.cancel")}
          </Button>
          <Button type="submit" disabled={pending}>
            {t("move.save")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
