/**
 * Dates and times in a workspace's IANA time zone, with Intl alone.
 *
 * Instants are Dates (UTC underneath). A LocalDate is a calendar day with no
 * zone; a LocalDateTime is a wall-clock time that means something only
 * together with a zone. Day arithmetic on LocalDates goes through Date.UTC, so
 * it never meets a DST change.
 */

export interface LocalDate {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
}

export interface LocalDateTime extends LocalDate {
  hour: number;
  minute: number;
  second?: number;
}

/** ISO weekday: 1 is Monday, 7 is Sunday (as Intl.Locale weekInfo counts). */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (!found) {
    // h23, so midnight is 0 and never 24.
    found = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hourCycle: "h23",
    });
    formatters.set(timeZone, found);
  }
  return found;
}

/** The wall-clock date and time of an instant in a zone. */
export function zonedParts(instant: Date, timeZone: string): Required<LocalDateTime> {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 1970,
    month: parts.month ?? 1,
    day: parts.day ?? 1,
    hour: (parts.hour ?? 0) % 24,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

/** The calendar day of an instant in a zone. */
export function zonedDate(instant: Date, timeZone: string): LocalDate {
  const { year, month, day } = zonedParts(instant, timeZone);
  return { year, month, day };
}

/** Today in a zone. */
export function todayIn(timeZone: string, now: Date = new Date()): LocalDate {
  return zonedDate(now, timeZone);
}

function wallMs(local: LocalDateTime): number {
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second ?? 0);
}

/** How far the zone's clock is ahead of UTC at an instant, in ms (whole seconds). */
function offsetAt(ms: number, timeZone: string): number {
  const at = Math.floor(ms / 1000) * 1000;
  return wallMs(zonedParts(new Date(at), timeZone)) - at;
}

/**
 * The instant a wall-clock time names in a zone.
 *
 * When clocks go back the same time happens twice; the earlier one wins. When
 * they go forward a time can be skipped; it moves forward by the gap (02:30 on
 * a spring-forward night in New York is 03:30), as Temporal's "compatible" does.
 */
export function zonedToUtc(local: LocalDateTime, timeZone: string): Date {
  const wall = wallMs(local);
  // Offsets never exceed 14 hours, so a day either side is before and after any change.
  const before = offsetAt(wall - DAY, timeZone);
  const after = offsetAt(wall + DAY, timeZone);
  const candidates = [...new Set([wall - before, wall - after])].sort((a, b) => a - b);
  for (const candidate of candidates) {
    if (offsetAt(candidate, timeZone) === wall - candidate) return new Date(candidate);
  }
  // A skipped time: read it with the offset from before the change.
  return new Date(wall - before);
}

/** "2026-12-02", or null when it is not a real date. */
export function parseLocalDate(text: string | null | undefined): LocalDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "");
  if (!match) return null;
  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  if (date.year < 1970 || date.year > 9999) return null;
  const check = new Date(Date.UTC(date.year, date.month - 1, date.day));
  if (check.getUTCMonth() !== date.month - 1 || check.getUTCDate() !== date.day) return null;
  return date;
}

/** "HH:MM" (24-hour), or null. */
export function parseLocalTime(text: string | null | undefined): { hour: number; minute: number } | null {
  const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(text ?? "");
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

export function formatLocalDate(date: LocalDate): string {
  return `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}`;
}

export function formatLocalTime(time: { hour: number; minute: number }): string {
  return `${pad(time.hour)}:${pad(time.minute)}`;
}

export function sameDate(a: LocalDate, b: LocalDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

function fromUtcDay(ms: number): LocalDate {
  const date = new Date(ms);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromUtcDay(Date.UTC(date.year, date.month - 1, date.day) + days * DAY);
}

/** The same day in another month, or that month's last day when it is shorter. */
export function addMonths(date: LocalDate, months: number): LocalDate {
  const first = new Date(Date.UTC(date.year, date.month - 1 + months, 1));
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth() + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, day: Math.min(date.day, last) };
}

export function weekdayOf(date: LocalDate): Weekday {
  const sunday0 = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
  return (sunday0 === 0 ? 7 : sunday0) as Weekday;
}

/**
 * The first day of the week where the locale reads it (Sunday for en-US and
 * ko, Monday for en-GB), or Monday when the runtime cannot say.
 */
export function firstDayOfWeek(locale: string): Weekday {
  try {
    const info = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
    const first = info.getWeekInfo?.().firstDay;
    if (first !== undefined && first >= 1 && first <= 7) return first as Weekday;
  } catch {
    // An odd locale tag: fall through.
  }
  return 1;
}

export function startOfWeek(date: LocalDate, firstDay: Weekday = 1): LocalDate {
  return addDays(date, -((weekdayOf(date) - firstDay + 7) % 7));
}

/** The 7 days of the week that holds a date. */
export function weekDays(date: LocalDate, firstDay: Weekday = 1): LocalDate[] {
  const start = startOfWeek(date, firstDay);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/** The weeks (7 days each) that cover a date's month, from the week of the 1st to the week of the last day. */
export function monthGrid(date: LocalDate, firstDay: Weekday = 1): LocalDate[][] {
  const first: LocalDate = { year: date.year, month: date.month, day: 1 };
  const last = addMonths(first, 1);
  const weeks: LocalDate[][] = [];
  let start = startOfWeek(first, firstDay);
  const end = Date.UTC(last.year, last.month - 1, 1);
  while (Date.UTC(start.year, start.month - 1, start.day) < end) {
    weeks.push(weekDays(start, firstDay));
    start = addDays(start, 7);
  }
  return weeks;
}

/** The instants a run of local days covers in a zone: from the first's midnight to the midnight after the last. */
export function daysRange(first: LocalDate, last: LocalDate, timeZone: string): { from: Date; to: Date } {
  return {
    from: zonedToUtc({ ...first, hour: 0, minute: 0 }, timeZone),
    to: zonedToUtc({ ...addDays(last, 1), hour: 0, minute: 0 }, timeZone),
  };
}

/** The instant on another local day at the same local time of day. */
export function moveToDay(instant: Date, day: LocalDate, timeZone: string): Date {
  const { hour, minute, second } = zonedParts(instant, timeZone);
  return zonedToUtc({ ...day, hour, minute, second }, timeZone);
}

/** The instant on a local day and hour, keeping the minutes (and seconds) it had. */
export function moveToHour(instant: Date, day: LocalDate, hour: number, timeZone: string): Date {
  const { minute, second } = zonedParts(instant, timeZone);
  return zonedToUtc({ ...day, hour, minute, second }, timeZone);
}
