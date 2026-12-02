import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  daysRange,
  firstDayOfWeek,
  formatLocalDate,
  monthGrid,
  moveToDay,
  moveToHour,
  parseLocalDate,
  parseLocalTime,
  startOfWeek,
  todayIn,
  weekDays,
  weekdayOf,
  zonedParts,
  zonedToUtc,
} from "@/lib/calendar/time";

const NY = "America/New_York";
const iso = (date: Date) => date.toISOString();
const day = (text: string) => {
  const parsed = parseLocalDate(text);
  if (!parsed) throw new Error(`bad date ${text}`);
  return parsed;
};

describe("zonedParts", () => {
  it("reads the wall clock in each zone", () => {
    const instant = new Date("2026-12-02T15:30:45Z");
    expect(zonedParts(instant, "UTC")).toEqual({ year: 2026, month: 12, day: 2, hour: 15, minute: 30, second: 45 });
    expect(zonedParts(instant, "Asia/Seoul")).toEqual({ year: 2026, month: 12, day: 3, hour: 0, minute: 30, second: 45 });
    expect(zonedParts(instant, NY)).toEqual({ year: 2026, month: 12, day: 2, hour: 10, minute: 30, second: 45 });
    expect(zonedParts(instant, "Europe/London")).toMatchObject({ day: 2, hour: 15 });
  });

  it("gives midnight as hour 0", () => {
    expect(zonedParts(new Date("2026-06-30T15:00:00Z"), "Asia/Seoul")).toMatchObject({ month: 7, day: 1, hour: 0, minute: 0 });
  });

  it("finds today in the zone, not on the server", () => {
    const now = new Date("2026-12-31T20:00:00Z");
    expect(todayIn("Asia/Seoul", now)).toEqual({ year: 2027, month: 1, day: 1 });
    expect(todayIn(NY, now)).toEqual({ year: 2026, month: 12, day: 31 });
  });
});

describe("zonedToUtc", () => {
  it("converts ordinary times", () => {
    expect(iso(zonedToUtc({ year: 2026, month: 12, day: 3, hour: 9, minute: 0 }, "Asia/Seoul"))).toBe("2026-12-03T00:00:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 12, day: 3, hour: 9, minute: 15 }, "UTC"))).toBe("2026-12-03T09:15:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 7, day: 1, hour: 9, minute: 0 }, "Europe/London"))).toBe("2026-07-01T08:00:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 1, day: 15, hour: 9, minute: 0 }, "Europe/London"))).toBe("2026-01-15T09:00:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 1, day: 15, hour: 9, minute: 0 }, NY))).toBe("2026-01-15T14:00:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 7, day: 15, hour: 9, minute: 0 }, NY))).toBe("2026-07-15T13:00:00.000Z");
  });

  it("round-trips with zonedParts", () => {
    for (const zone of ["UTC", "Asia/Seoul", "Europe/London", NY]) {
      for (const text of ["2026-03-08T06:59:00Z", "2026-03-08T07:00:00Z", "2026-11-01T05:30:00Z", "2026-11-01T07:30:00Z", "2026-03-29T01:00:00Z"]) {
        const instant = new Date(text);
        expect(iso(zonedToUtc(zonedParts(instant, zone), zone)), `${zone} ${text}`).toBe(iso(instant));
      }
    }
    // The second 01:30 of New York's fall-back night reads back as the first.
    expect(iso(zonedToUtc(zonedParts(new Date("2026-11-01T06:30:00Z"), NY), NY))).toBe("2026-11-01T05:30:00.000Z");
  });

  it("moves a skipped spring-forward time forward by the gap (New York)", () => {
    // 8 March 2026: 02:00 EST becomes 03:00 EDT.
    expect(iso(zonedToUtc({ year: 2026, month: 3, day: 8, hour: 1, minute: 59 }, NY))).toBe("2026-03-08T06:59:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NY))).toBe("2026-03-08T07:30:00.000Z");
    expect(zonedParts(zonedToUtc({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NY), NY)).toMatchObject({ hour: 3, minute: 30 });
    expect(iso(zonedToUtc({ year: 2026, month: 3, day: 8, hour: 3, minute: 0 }, NY))).toBe("2026-03-08T07:00:00.000Z");
  });

  it("takes the earlier of a repeated fall-back time (New York)", () => {
    // 1 November 2026: 02:00 EDT becomes 01:00 EST, so 01:30 happens twice.
    expect(iso(zonedToUtc({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, NY))).toBe("2026-11-01T05:30:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 11, day: 1, hour: 0, minute: 30 }, NY))).toBe("2026-11-01T04:30:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 11, day: 1, hour: 2, minute: 0 }, NY))).toBe("2026-11-01T07:00:00.000Z");
  });

  it("handles London's changes too", () => {
    // 29 March 2026: 01:00 GMT becomes 02:00 BST; 25 October: 02:00 BST becomes 01:00 GMT.
    expect(iso(zonedToUtc({ year: 2026, month: 3, day: 29, hour: 1, minute: 30 }, "Europe/London"))).toBe("2026-03-29T01:30:00.000Z");
    expect(iso(zonedToUtc({ year: 2026, month: 10, day: 25, hour: 1, minute: 30 }, "Europe/London"))).toBe("2026-10-25T00:30:00.000Z");
  });
});

describe("local dates", () => {
  it("parses only real dates", () => {
    expect(parseLocalDate("2026-12-02")).toEqual({ year: 2026, month: 12, day: 2 });
    expect(parseLocalDate("2028-02-29")).toEqual({ year: 2028, month: 2, day: 29 });
    for (const bad of ["2026-02-29", "2026-13-01", "2026-1-01", "", null, undefined, "12/02/2026", "2026-12-02T00:00"]) {
      expect(parseLocalDate(bad)).toBeNull();
    }
    expect(formatLocalDate({ year: 2026, month: 3, day: 8 })).toBe("2026-03-08");
  });

  it("parses times", () => {
    expect(parseLocalTime("09:05")).toEqual({ hour: 9, minute: 5 });
    expect(parseLocalTime("23:59:00")).toEqual({ hour: 23, minute: 59 });
    expect(parseLocalTime("24:00")).toBeNull();
    expect(parseLocalTime("9:05")).toBeNull();
  });

  it("adds days and months across their ends", () => {
    expect(addDays(day("2026-12-31"), 1)).toEqual(day("2027-01-01"));
    expect(addDays(day("2026-03-01"), -1)).toEqual(day("2026-02-28"));
    expect(addMonths(day("2026-01-31"), 1)).toEqual(day("2026-02-28"));
    expect(addMonths(day("2026-12-15"), 1)).toEqual(day("2027-01-15"));
    expect(addMonths(day("2026-01-15"), -1)).toEqual(day("2025-12-15"));
  });

  it("knows weekdays", () => {
    expect(weekdayOf(day("2026-12-02"))).toBe(3);
    expect(weekdayOf(day("2026-12-06"))).toBe(7);
    expect(startOfWeek(day("2026-12-06"))).toEqual(day("2026-11-30"));
    expect(startOfWeek(day("2026-12-06"), 7)).toEqual(day("2026-12-06"));
    expect(startOfWeek(day("2026-12-05"), 7)).toEqual(day("2026-11-29"));
  });

  it("reads the locale's first day of the week", () => {
    expect(firstDayOfWeek("en-GB")).toBe(1);
    expect([1, 7]).toContain(firstDayOfWeek("ko"));
    expect(firstDayOfWeek("not a locale")).toBe(1);
  });
});

describe("grids", () => {
  it("builds a Monday-first month of whole weeks", () => {
    const weeks = monthGrid(day("2026-12-17"));
    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(formatLocalDate(weeks[0]![0]!)).toBe("2026-11-30");
    expect(formatLocalDate(weeks[4]![6]!)).toBe("2027-01-03");
  });

  it("builds a Sunday-first month", () => {
    const weeks = monthGrid(day("2026-02-10"), 7);
    // February 2026 starts on a Sunday and has exactly four weeks.
    expect(weeks).toHaveLength(4);
    expect(formatLocalDate(weeks[0]![0]!)).toBe("2026-02-01");
    expect(formatLocalDate(weeks[3]![6]!)).toBe("2026-02-28");
  });

  it("builds six weeks when the month needs them", () => {
    // August 2026 starts on a Saturday.
    expect(monthGrid(day("2026-08-01"))).toHaveLength(6);
  });

  it("builds a week", () => {
    expect(weekDays(day("2026-12-02")).map(formatLocalDate)).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(formatLocalDate(weekDays(day("2026-12-02"), 7)[0]!)).toBe("2026-11-29");
  });

  it("covers a run of days in UTC instants", () => {
    const { from, to } = daysRange(day("2026-11-30"), day("2026-12-06"), "Asia/Seoul");
    expect(iso(from)).toBe("2026-11-29T15:00:00.000Z");
    expect(iso(to)).toBe("2026-12-06T15:00:00.000Z");
    const fallBack = daysRange(day("2026-11-01"), day("2026-11-01"), NY);
    expect(fallBack.to.getTime() - fallBack.from.getTime()).toBe(25 * 3_600_000);
  });
});

describe("moving posts", () => {
  it("keeps the local time of day on another day", () => {
    const at = new Date("2026-12-03T00:30:00Z"); // 09:30 in Seoul
    expect(iso(moveToDay(at, day("2026-12-10"), "Asia/Seoul"))).toBe("2026-12-10T00:30:00.000Z");
  });

  it("keeps the local time across a DST change", () => {
    const at = new Date("2026-10-30T13:00:00Z"); // 09:00 EDT on Friday
    expect(iso(moveToDay(at, day("2026-11-02"), NY))).toBe("2026-11-02T14:00:00.000Z"); // 09:00 EST
    expect(iso(moveToDay(at, day("2026-11-02"), "UTC"))).toBe("2026-11-02T13:00:00.000Z");
  });

  it("sets the hour and keeps the minutes", () => {
    const at = new Date("2026-12-03T00:45:00Z"); // 09:45 in Seoul
    expect(iso(moveToHour(at, day("2026-12-04"), 14, "Asia/Seoul"))).toBe("2026-12-04T05:45:00.000Z");
    expect(iso(moveToHour(new Date("2026-03-07T15:20:00Z"), day("2026-03-08"), 2, NY))).toBe("2026-03-08T07:20:00.000Z");
  });
});
