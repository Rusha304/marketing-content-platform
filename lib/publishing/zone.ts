/**
 * Wall-clock times in a workspace's time zone, without a date library: a
 * date-time picker gives "2027-03-31T09:30" meaning 9:30 in that zone, and the
 * database stores the instant in UTC.
 */

import { zonedToUtc as calendarZonedToUtc, parseLocalDate, parseLocalTime } from "@/lib/calendar/time";

/**
 * The instant a "YYYY-MM-DDTHH:mm" wall-clock time names in a zone. The same
 * reading as the calendar's: a time skipped by a clock change moves forward,
 * and a repeated one is read with the earlier offset.
 */
export function zonedToUtc(wall: string, timeZone: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(wall);
  const date = parseLocalDate(match?.[1]);
  const time = parseLocalTime(match?.[2]);
  if (!date || !time) return null;
  const instant = calendarZonedToUtc({ ...date, ...time }, timeZone);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

/** "YYYY-MM-DDTHH:mm" for an instant in a zone, as a date-time picker wants it. */
export function utcToZoned(instant: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
