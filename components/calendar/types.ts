import type { Database } from "@/lib/db/types";

type Enums = Database["public"]["Enums"];

/** One day cell, with its labels already formatted on the server. */
export interface CalendarDay {
  /** YYYY-MM-DD in the workspace's zone. */
  key: string;
  /** The day of the month as the reader's language writes it. */
  number: string;
  /** The full date, for screen readers. */
  label: string;
  inMonth: boolean;
  today: boolean;
}

/** One scheduled post, placed and labelled in the workspace's zone. */
export interface CalendarItem {
  id: string;
  scheduledAt: string;
  /** Local day (YYYY-MM-DD) and hour, for placing it on the grid. */
  dateKey: string;
  hour: number;
  /** Local time as the reader's language writes it, and as HH:MM for the time field. */
  time: string;
  localTime: string;
  account: string;
  channel: Enums["channel"];
  language: string;
  postStatus: Enums["post_status"];
  status: Enums["schedule_status"];
  /** The post's review page. */
  href: string;
  /** Where it went live, once published (http or https only). */
  permalink: string | null;
}
