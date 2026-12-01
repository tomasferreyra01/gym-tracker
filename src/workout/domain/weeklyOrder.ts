import { addDays, fromLocalDate } from './dates';
import { DAY_KEYS, type Routine, type RoutineId, type SetEntry, type WeeklyOrder } from './types';

/** The split the user trains: every Monday starts again from Hamstring. */
export const DEFAULT_WEEKLY_ORDER: readonly RoutineId[] = ['hamstring', 'push', 'pull', 'squat', 'upper'];

/** The Monday of the week a YYYY-MM-DD date falls in (weeks run Monday to Sunday, local time). */
export const weekStart = (date: string): string => addDays(date, -((fromLocalDate(date).getDay() + 6) % 7));

/** The Sunday closing that week. */
export const weekEnd = (date: string): string => addDays(weekStart(date), 6);

const unique = (ids: unknown[]): WeeklyOrder => [...new Set(ids.filter((id): id is RoutineId => typeof id === 'string' && id !== ''))];

/** A stored order made safe: routine ids only, each once. Undefined when nothing usable is stored. */
export function normalizeOrder(raw: unknown): WeeklyOrder | undefined {
  return Array.isArray(raw) ? unique(raw) : undefined;
}

/**
 * The order a weekday schedule (what was stored before the weekly order: a routine or rest per
 * weekday) stood for: its routines from Monday to Sunday, rest days skipped, each routine once.
 * Undefined when `raw` is not a schedule.
 */
export function orderFromSchedule(raw: unknown): WeeklyOrder | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const stored = raw as Record<string, unknown>;
  return unique(DAY_KEYS.map((day) => stored[day]));
}

/** The routines with at least one live set in the week of `date`. */
export function doneThisWeek(sets: SetEntry[], date: string): Set<RoutineId> {
  const from = weekStart(date);
  const to = weekEnd(date);
  return new Set(sets.filter((s) => !s.deleted && s.date >= from && s.date <= to).map((s) => s.routineId));
}

const exists = (routines: Routine[], id: RoutineId) => routines.some((r) => r.id === id);

/** The order as it can be trained: without routines that no longer exist. */
export const activeOrder = (order: readonly RoutineId[], routines: Routine[]): WeeklyOrder => unique([...order]).filter((id) => exists(routines, id));

/**
 * The routine to do next: the first of the order not done yet this week. A missed day changes
 * nothing (the routine simply waits), and one done out of turn is skipped when its turn comes.
 * Null when the week is complete or the order is empty.
 */
export function suggestedRoutine(order: readonly RoutineId[], routines: Routine[], done: ReadonlySet<RoutineId>): RoutineId | null {
  return activeOrder(order, routines).find((id) => !done.has(id)) ?? null;
}

/**
 * The routine the Log tab opens with: the one already being logged today (app relaunched
 * mid-session), else the suggested one. `sets` must cover the week of `date`.
 */
export function defaultRoutine(input: { order: readonly RoutineId[]; routines: Routine[]; date: string; sets: SetEntry[] }): RoutineId | null {
  const { order, routines, date, sets } = input;
  const newest = sets
    .filter((s) => !s.deleted && s.date === date && exists(routines, s.routineId))
    .reduce<SetEntry | undefined>((last, s) => (!last || s.createdAt > last.createdAt ? s : last), undefined);
  return newest?.routineId ?? suggestedRoutine(order, routines, doneThisWeek(sets, date));
}

/** Routines as the week runs, then the ones that are not in the order. */
export function inWeekOrder(routines: Routine[], order: readonly RoutineId[]): Routine[] {
  const position = (r: Routine) => {
    const at = order.indexOf(r.id);
    return at < 0 ? order.length : at;
  };
  return routines.map((r, i) => ({ r, i })).sort((a, b) => position(a.r) - position(b.r) || a.i - b.i).map((x) => x.r);
}

/** The order with the routine at `from` moved to `to`; unchanged when either is out of range. */
export function moveInOrder(order: readonly RoutineId[], from: number, to: number): WeeklyOrder {
  const next = [...order];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** The order with a routine added at the end (a routine already in it stays where it is). */
export const addToOrder = (order: readonly RoutineId[], id: RoutineId): WeeklyOrder => unique([...order, id]);

export const removeFromOrder = (order: readonly RoutineId[], id: RoutineId): WeeklyOrder => order.filter((x) => x !== id);
