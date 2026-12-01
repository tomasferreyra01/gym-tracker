import type { DayKey } from './types';

/** Local date as YYYY-MM-DD (not UTC, so late-evening workouts keep the right day). */
export function toLocalDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const BY_JS_DAY: Record<number, DayKey> = { 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri' };

/** Weekday key for today; weekends fall back to Monday's template. */
export function dayKeyFor(d: Date = new Date()): DayKey {
  return BY_JS_DAY[d.getDay()] ?? 'mon';
}
