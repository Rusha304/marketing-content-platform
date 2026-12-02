"use client";

import { cn } from "cn";
import {
  BanIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  ExternalLinkIcon,
  GripVerticalIcon,
  Loader2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition, type DragEvent } from "react";
import { toast } from "sonner";
import { MoveDialog, useMoveError } from "@/components/calendar/move-dialog";
import type { CalendarDay, CalendarItem } from "@/components/calendar/types";
import { Button } from "@/components/ui/button";
import { reschedule } from "@/lib/calendar/actions";
import { moveToDay, moveToHour, parseLocalDate } from "@/lib/calendar/time";
import { reach } from "@/lib/reach";

const STATUS_ICONS = {
  scheduled: ClockIcon,
  publishing: Loader2Icon,
  published: CircleCheckIcon,
  failed: CircleAlertIcon,
  needs_attention: TriangleAlertIcon,
  cancelled: BanIcon,
} as const;

const STATUS_TONES = {
  scheduled: "text-muted-foreground",
  publishing: "text-blue-600 dark:text-blue-400",
  published: "text-green-600 dark:text-green-400",
  failed: "text-destructive",
  needs_attention: "text-amber-600 dark:text-amber-400",
  cancelled: "text-muted-foreground",
} as const;

/**
 * Where a drop on a day (or an hour of it) moves a post, or null when it is
 * not a real move to a time still ahead: the server reads a past time as "now".
 */
function destination(item: CalendarItem, dayKey: string, hour: number | undefined, timezone: string, now: number): Date | null {
  const day = parseLocalDate(dayKey);
  if (!day) return null;
  const from = new Date(item.scheduledAt);
  const at = hour === undefined ? moveToDay(from, day, timezone) : moveToHour(from, day, hour, timezone);
  return at.getTime() > now && at.getTime() !== from.getTime() ? at : null;
}

/**
 * The month or week grid. Owners and editors drag a scheduled post to another
 * day (keeping its time of day) or, in the week view, to another hour (keeping
 * its minutes); the Reschedule button does the same from the keyboard.
 */
export function CalendarBoard({
  workspace,
  timezone,
  view,
  weeks,
  weekdays,
  hours,
  items,
  canEdit,
}: {
  workspace: string;
  timezone: string;
  view: "month" | "week";
  /** Month: the weeks of the month. Week: one week. */
  weeks: CalendarDay[][];
  /** Column headings, in grid order. */
  weekdays: string[];
  /** Row headings for the week view. */
  hours: { hour: number; label: string }[];
  items: CalendarItem[];
  canEdit: boolean;
}) {
  const t = useTranslations("calendar");
  const format = useFormatter();
  const router = useRouter();
  const errorText = useMoveError();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [editing, setEditing] = useState<CalendarItem | null>(null);
  const [, startTransition] = useTransition();
  const grid = useRef<HTMLDivElement>(null);
  // After a move from the keyboard the entry is drawn in its new cell; focus follows it there.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    const button = grid.current?.querySelector<HTMLElement>(`[data-reschedule="${CSS.escape(id)}"]`);
    (button ?? grid.current)?.focus();
  }, [items]);

  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const bySlot = useMemo(() => {
    const slots = new Map<string, CalendarItem[]>();
    for (const item of items) {
      const key = view === "month" ? item.dateKey : `${item.dateKey}T${item.hour}`;
      slots.set(key, [...(slots.get(key) ?? []), item]);
    }
    return slots;
  }, [items, view]);

  const movable = (item: CalendarItem) => canEdit && item.status === "scheduled";

  const moved = (at: Date) => {
    toast.success(t("move.done", { when: format.dateTime(at, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }) }));
    router.refresh();
  };

  const drop = (item: CalendarItem, at: Date) =>
    startTransition(async () => {
      setMoving(item.id);
      const result = await reach(() => reschedule({ workspace, scheduled: item.id, at: at.toISOString() }));
      setMoving(null);
      if (result?.ok) moved(at);
      else toast.error(errorText(result));
    });

  /** Drop handling for a day cell (month) or an hour slot (week). */
  const target = (dayKey: string, hour?: number) => {
    if (!canEdit) return {};
    const key = hour === undefined ? dayKey : `${dayKey}T${hour}`;
    const dragged = dragging ? byId.get(dragging) : undefined;
    return {
      "data-drop-over": over === key ? "" : undefined,
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!dragged || !destination(dragged, dayKey, hour, timezone, Date.now())) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (over !== key) setOver(key);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setOver((current) => (current === key ? null : current));
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        setOver(null);
        setDragging(null);
        const at = dragged ? destination(dragged, dayKey, hour, timezone, Date.now()) : null;
        if (dragged && at) drop(dragged, at);
      },
    };
  };

  const entry = (item: CalendarItem) => (
    <Entry
      key={item.id}
      item={item}
      movable={movable(item)}
      moving={moving === item.id}
      onReschedule={() => setEditing(item)}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", item.id);
        setDragging(item.id);
      }}
      onDragEnd={() => {
        setDragging(null);
        setOver(null);
      }}
    />
  );

  const dropStyle = "data-[drop-over]:bg-primary/5 data-[drop-over]:ring-2 data-[drop-over]:ring-primary data-[drop-over]:ring-inset";

  return (
    <>
      <div ref={grid} tabIndex={-1} className="overflow-x-auto rounded-lg border outline-none" data-testid="calendar-grid" data-view={view}>
        {view === "month" ? (
          <table className="w-full min-w-[56rem] table-fixed border-collapse text-sm">
            <thead>
              <tr>
                {weekdays.map((label) => (
                  <th key={label} scope="col" className="border-b bg-muted/40 px-2 py-1.5 text-left text-xs font-medium text-muted-foreground">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week[0]?.key}>
                  {week.map((day) => (
                    <td
                      key={day.key}
                      aria-current={day.today ? "date" : undefined}
                      data-day={day.key}
                      className={cn("h-28 border-t border-l p-1 align-top first:border-l-0", !day.inMonth && "bg-muted/30", dropStyle)}
                      {...target(day.key)}
                    >
                      <DayHeading day={day} todayLabel={t("today")} />
                      {(bySlot.get(day.key)?.length ?? 0) > 0 && <ul className="mt-1 flex flex-col gap-1">{bySlot.get(day.key)?.map(entry)}</ul>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[60rem] table-fixed border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className="w-20 border-b bg-muted/40 px-2 py-1.5 text-left text-xs font-medium text-muted-foreground">
                  {t("hour")}
                </th>
                {(weeks[0] ?? []).map((day, index) => (
                  <th
                    key={day.key}
                    scope="col"
                    aria-current={day.today ? "date" : undefined}
                    className="border-b border-l bg-muted/40 px-2 py-1.5 text-left text-xs font-medium text-muted-foreground"
                  >
                    <span className="block">{weekdays[index]}</span>
                    <DayHeading day={day} todayLabel={t("today")} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {hours.map(({ hour, label }) => (
                <tr key={hour}>
                  <th scope="row" className="border-t px-2 py-1 text-left align-top text-xs font-normal whitespace-nowrap text-muted-foreground tabular-nums">
                    {label}
                  </th>
                  {(weeks[0] ?? []).map((day) => {
                    const slot = bySlot.get(`${day.key}T${hour}`) ?? [];
                    return (
                      <td
                        key={day.key}
                        data-day={day.key}
                        data-hour={hour}
                        className={cn("h-10 border-t border-l p-1 align-top", day.today && "bg-muted/20", dropStyle)}
                        {...target(day.key, hour)}
                      >
                        {slot.length > 0 && <ul className="flex flex-col gap-1">{slot.map(entry)}</ul>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && (
        <MoveDialog
          key={editing.id}
          item={editing}
          workspace={workspace}
          timezone={timezone}
          onClose={() => setEditing(null)}
          onMoved={(at) => {
            refocus.current = editing.id;
            moved(at);
          }}
        />
      )}
    </>
  );
}

function DayHeading({ day, todayLabel }: { day: CalendarDay; todayLabel: string }) {
  return (
    <div className="flex items-center gap-1.5 px-1">
      <span
        className={cn(
          "inline-flex min-w-6 justify-center rounded-full px-1.5 text-xs tabular-nums",
          day.today ? "bg-primary font-semibold text-primary-foreground" : day.inMonth ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <span className="sr-only">{day.label}</span>
        <span aria-hidden>{day.number}</span>
      </span>
      {day.today && <span className="text-xs font-medium">{todayLabel}</span>}
    </div>
  );
}

function Entry({
  item,
  movable,
  moving,
  onReschedule,
  onDragStart,
  onDragEnd,
}: {
  item: CalendarItem;
  movable: boolean;
  moving: boolean;
  onReschedule: () => void;
  onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
}) {
  const t = useTranslations("calendar");
  const review = useTranslations("review");
  const channels = useTranslations("campaigns.channels");
  const StatusIcon = STATUS_ICONS[item.status];

  return (
    <li
      draggable={movable && !moving}
      onDragStart={movable ? onDragStart : undefined}
      onDragEnd={movable ? onDragEnd : undefined}
      aria-busy={moving || undefined}
      data-testid="calendar-entry"
      data-status={item.status}
      className={cn(
        "flex min-w-0 flex-col gap-0.5 rounded-md border bg-background p-1.5 text-xs",
        movable && "cursor-grab active:cursor-grabbing",
        moving && "opacity-60",
      )}
    >
      <div className="flex min-w-0 items-start gap-1">
        {movable && <GripVerticalIcon aria-hidden className="mt-0.5 size-3 shrink-0 text-muted-foreground" />}
        <Link
          href={item.href}
          draggable={false}
          className="min-w-0 flex-1 rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="tabular-nums">{item.time}</span> <span className="[overflow-wrap:anywhere]">{item.account}</span>
        </Link>
      </div>
      <p className="text-muted-foreground">
        {channels(item.channel)} · {item.language}
      </p>
      <p>{t("entry.approval", { status: review(`status.${item.postStatus}`) })}</p>
      <p className="flex items-center gap-1">
        <StatusIcon
          aria-hidden
          className={cn("size-3 shrink-0", STATUS_TONES[item.status], item.status === "publishing" && "animate-spin motion-reduce:animate-none")}
        />
        {t("entry.publish", { status: t(`scheduleStatus.${item.status}`) })}
      </p>
      {item.status === "published" && item.permalink && (
        <a
          href={item.permalink}
          target="_blank"
          rel="noopener noreferrer"
          draggable={false}
          className="inline-flex w-fit items-center gap-1 rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("entry.viewPost")}
          <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
          <span className="sr-only">{t("entry.newTab")}</span>
        </a>
      )}
      {movable && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="mt-0.5 w-fit"
          onClick={onReschedule}
          disabled={moving}
          data-reschedule={item.id}
          aria-label={t("entry.rescheduleLabel", { time: item.time, account: item.account })}
        >
          {moving ? t("entry.moving") : t("entry.reschedule")}
        </Button>
      )}
    </li>
  );
}
