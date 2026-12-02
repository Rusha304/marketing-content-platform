import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { CalendarBoard } from "@/components/calendar/calendar-board";
import type { CalendarDay, CalendarItem } from "@/components/calendar/types";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { calendarCampaigns, calendarEntries, CHANNELS, ENTRY_LIMIT, SCHEDULE_STATUSES } from "@/lib/calendar/queries";
import {
  addDays,
  addMonths,
  daysRange,
  firstDayOfWeek,
  formatLocalDate,
  formatLocalTime,
  monthGrid,
  parseLocalDate,
  todayIn,
  weekDays,
  zonedParts,
  type LocalDate,
} from "@/lib/calendar/time";
import { getWorkspace } from "@/lib/workspaces/queries";

type Search = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Noon UTC on a local day: formatting it in UTC names that day whatever the reader's zone. */
const noon = (date: LocalDate) => new Date(Date.UTC(date.year, date.month - 1, date.day, 12));

/** Only web links are shown as links; anything else a provider returns is dropped. */
function webLink(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<Search>;
}) {
  const [workspace, search, locale] = await Promise.all([getWorkspace((await params).workspace), searchParams, getLocale()]);
  const timezone = workspace.timezone;
  const view = one(search.view) === "week" ? "week" : "month";
  const today = todayIn(timezone);
  const anchor = parseLocalDate(one(search.date)) ?? today;
  const filters = {
    campaign: z.uuid().safeParse(one(search.campaign)).data,
    channel: CHANNELS.find((channel) => channel === one(search.channel)),
    status: SCHEDULE_STATUSES.find((status) => status === one(search.status)),
  };

  const firstDay = firstDayOfWeek(locale);
  const grid = view === "month" ? monthGrid(anchor, firstDay) : [weekDays(anchor, firstDay)];
  const days = grid.flat();
  const first = days[0] ?? anchor;
  const last = days.at(-1) ?? anchor;
  const [{ entries, truncated }, campaigns, t, channels, format] = await Promise.all([
    calendarEntries(workspace.id, daysRange(first, last, timezone), filters),
    calendarCampaigns(workspace.id),
    getTranslations("calendar"),
    getTranslations("campaigns.channels"),
    getFormatter(),
  ]);
  const canEdit = workspace.role === "owner" || workspace.role === "editor";

  const todayKey = formatLocalDate(today);
  const weeks: CalendarDay[][] = grid.map((week) =>
    week.map((date) => ({
      key: formatLocalDate(date),
      number: format.dateTime(noon(date), { day: "numeric", timeZone: "UTC" }),
      label: format.dateTime(noon(date), { dateStyle: "full", timeZone: "UTC" }),
      inMonth: view === "week" || date.month === anchor.month,
      today: formatLocalDate(date) === todayKey,
    })),
  );
  const weekdays = (grid[0] ?? []).map((date) => format.dateTime(noon(date), { weekday: "short", timeZone: "UTC" }));
  const hours =
    view === "week"
      ? Array.from({ length: 24 }, (_, hour) => ({
          hour,
          label: format.dateTime(new Date(Date.UTC(2026, 0, 1, hour)), { hour: "numeric", timeZone: "UTC" }),
        }))
      : [];
  const items: CalendarItem[] = entries.map((entry) => {
    const at = new Date(entry.scheduledAt);
    const local = zonedParts(at, timezone);
    return {
      id: entry.id,
      scheduledAt: entry.scheduledAt,
      dateKey: formatLocalDate(local),
      hour: local.hour,
      time: format.dateTime(at, { timeStyle: "short", timeZone: timezone }),
      localTime: formatLocalTime(local),
      account: entry.account?.displayName || entry.account?.handle || t("entry.noAccount"),
      channel: entry.post.channel,
      language: entry.post.language,
      postStatus: entry.post.status,
      status: entry.status,
      href: `/${workspace.id}/campaigns/${entry.post.campaignId}/posts/${entry.post.id}`,
      permalink: webLink(entry.permalink),
    };
  });

  // Every link keeps the view, date and filters except what it changes; null drops a value.
  const href = (changes: Partial<Record<"view" | "date" | "campaign" | "channel" | "status", string | null>>) => {
    const query = new URLSearchParams();
    const next = { view, date: formatLocalDate(anchor), ...filters, ...changes };
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value);
    return `/${workspace.id}/calendar?${query.toString()}`;
  };
  const step = (direction: -1 | 1) => formatLocalDate(view === "month" ? addMonths(anchor, direction) : addDays(anchor, 7 * direction));
  const title =
    view === "month"
      ? format.dateTime(noon(anchor), { year: "numeric", month: "long", timeZone: "UTC" })
      : format.dateTimeRange(noon(first), noon(last), { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  const filtered = Boolean(filters.campaign || filters.channel || filters.status);
  const outline = buttonVariants({ variant: "outline", size: "sm" });

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description", { timezone })}</p>
        {canEdit && <p className="text-sm text-muted-foreground">{t("move.dragHint")}</p>}
      </div>

      {/* The key resets the selects to the URL's filters after a link changes them without a reload. */}
      <form
        key={`${filters.campaign ?? ""}|${filters.channel ?? ""}|${filters.status ?? ""}`}
        method="get"
        action={`/${workspace.id}/calendar`}
        aria-label={t("filters.label")}
        className="flex flex-wrap items-end gap-3"
        data-testid="calendar-filters"
      >
        <input type="hidden" name="view" value={view} />
        <input type="hidden" name="date" value={formatLocalDate(anchor)} />
        <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-56">
          <Label htmlFor="calendar-campaign">{t("filters.campaign")}</Label>
          <NativeSelect id="calendar-campaign" name="campaign" defaultValue={filters.campaign ?? ""}>
            <option value="">{t("filters.allCampaigns")}</option>
            {campaigns.map((campaign) => (
              <option key={campaign.id} value={campaign.id}>
                {campaign.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-40">
          <Label htmlFor="calendar-channel">{t("filters.channel")}</Label>
          <NativeSelect id="calendar-channel" name="channel" defaultValue={filters.channel ?? ""}>
            <option value="">{t("filters.allChannels")}</option>
            {CHANNELS.map((channel) => (
              <option key={channel} value={channel}>
                {channels(channel)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-44">
          <Label htmlFor="calendar-status">{t("filters.status")}</Label>
          <NativeSelect id="calendar-status" name="status" defaultValue={filters.status ?? ""}>
            <option value="">{t("filters.allStatuses")}</option>
            {SCHEDULE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`scheduleStatus.${status}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline">
            {t("filters.apply")}
          </Button>
          {filtered && (
            <Link href={href({ campaign: null, channel: null, status: null })} className={buttonVariants({ variant: "ghost" })}>
              {t("filters.clear")}
            </Link>
          )}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tabular-nums" data-testid="calendar-title">
          {title}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label={t("navigation")} className="flex flex-wrap items-center gap-2">
            <Link href={href({ date: step(-1) })} className={outline}>
              <ChevronLeftIcon aria-hidden />
              {view === "month" ? t("previousMonth") : t("previousWeek")}
            </Link>
            <Link href={href({ date: null })} className={outline}>
              {t("today")}
            </Link>
            <Link href={href({ date: step(1) })} className={outline}>
              {view === "month" ? t("nextMonth") : t("nextWeek")}
              <ChevronRightIcon aria-hidden />
            </Link>
          </nav>
          <nav aria-label={t("views.label")} className="flex gap-1">
            {(["month", "week"] as const).map((option) => (
              <Link
                key={option}
                href={href({ view: option })}
                aria-current={view === option ? "page" : undefined}
                className={buttonVariants({ variant: view === option ? "secondary" : "ghost", size: "sm" })}
              >
                {t(`views.${option}`)}
              </Link>
            ))}
          </nav>
        </div>
      </div>

      {truncated && (
        <p role="status" className="text-sm">
          {t("truncated", { count: ENTRY_LIMIT })}
        </p>
      )}
      {entries.length === 0 && (
        <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed p-6" data-testid="calendar-empty">
          <p className="font-medium">{t("empty.title")}</p>
          <p className="text-sm text-muted-foreground">{t("empty.body")}</p>
          <Link href={`/${workspace.id}/campaigns`} className={`${outline} mt-2`}>
            {t("empty.action")}
          </Link>
        </div>
      )}

      <CalendarBoard
        workspace={workspace.id}
        timezone={timezone}
        view={view}
        weeks={weeks}
        weekdays={weekdays}
        hours={hours}
        items={items}
        canEdit={canEdit}
      />
    </>
  );
}
