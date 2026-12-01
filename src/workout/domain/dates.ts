import type { DayKey } from './types';

/** Local date as YYYY-MM-DD (not UTC, so late-evening workouts keep the right day). */
export function toLocalDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Local midnight of a YYYY-MM-DD date. */
export function fromLocalDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Milliseconds from `now` until the local date changes (always > 0). */
export function msUntilNextLocalDay(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(1, next.getTime() - now.getTime());
}

const BY_JS_DAY: readonly DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** The weekday of a date. */
export function dayKeyFor(d: Date = new Date()): DayKey {
  return BY_JS_DAY[d.getDay()];
}

/** The weekday of a YYYY-MM-DD date. */
export const dayKeyOf = (date: string): DayKey => dayKeyFor(fromLocalDate(date));

/** The local date `days` after (or, negative, before) a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = fromLocalDate(date);
  d.setDate(d.getDate() + days);
  return toLocalDate(d);
}
