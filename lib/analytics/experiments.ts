import type { ContentType } from "@/lib/analytics/taxonomy";
import { addDays, todayIn, zonedToUtc } from "@/lib/calendar/time";

/** An experiment's readout waits for this many mature items in every arm. */
export const READOUT_MIN = 5;
/** Posts each arm is given in the suggested schedule. */
const ROUNDS = 3;

/**
 * Posting times for an experiment: one a day from tomorrow, at the same hour
 * every day, the arms taking turns, so no arm gets the better hour or weekday.
 */
export function interleavedSlots(arms: ContentType[], now: Date, timeZone: string, hour: number): { at: Date; type: ContentType }[] {
  if (arms.length === 0) return [];
  const start = todayIn(timeZone, now);
  const slots: { at: Date; type: ContentType }[] = [];
  for (let i = 0; i < arms.length * ROUNDS; i++) {
    const day = addDays(start, i + 1);
    // Each round starts with the next arm, so no arm always goes first in the week.
    const type = arms[(i + Math.floor(i / arms.length)) % arms.length]!;
    slots.push({ at: zonedToUtc({ ...day, hour: Math.min(23, Math.max(0, hour)), minute: 0, second: 0 }, timeZone), type });
  }
  return slots;
}
