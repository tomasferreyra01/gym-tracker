import { addDays, dayKeyOf } from './dates';
import { DAY_KEYS, type DayKey, type Routine, type RoutineId, type SetEntry, type WeekSchedule } from './types';

/** Weekends rest; any routine can still be picked on any day from the Log tab. */
export const DEFAULT_SCHEDULE: WeekSchedule = { mon: 'hamstring', tue: 'push', wed: 'pull', thu: 'squat', fri: 'upper', sat: null, sun: null };

/**
 * What a weekday meant while routines were identified by the day they were done on (before
 * storage v5 / sync protocol 3). Data from back then is given its routine through this table,
 * whatever the schedule says today.
 */
const LEGACY_ROUTINE_BY_DAY: ReadonlyMap<unknown, RoutineId> = new Map([
  ['mon', 'push'],
  ['tue', 'pull'],
  ['wed', 'squat'],
  ['thu', 'upper'],
  ['fri', 'hamstring'],
]);

export const legacyRoutineId = (dayKey: unknown): RoutineId | undefined => LEGACY_ROUTINE_BY_DAY.get(dayKey);

/** A stored schedule made whole: every weekday present, anything that is not a routine id is rest. */
export function normalizeSchedule(raw: unknown): WeekSchedule {
  const stored = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
  if (!stored) return { ...DEFAULT_SCHEDULE };
  const entries = DAY_KEYS.map((day) => [day, typeof stored[day] === 'string' && stored[day] ? stored[day] : null] as const);
  return Object.fromEntries(entries) as WeekSchedule;
}

const exists = (routines: Routine[], id: RoutineId | null | undefined): id is RoutineId => !!id && routines.some((r) => r.id === id);

/** The routine planned for a date; null on a rest day (or when the planned routine was deleted). */
export function scheduledRoutine(schedule: WeekSchedule, routines: Routine[], date: string): RoutineId | null {
  const id = schedule[dayKeyOf(date)];
  return exists(routines, id) ? id : null;
}

export interface UpcomingRoutine {
  date: string;
  dayKey: DayKey;
  routineId: RoutineId;
}

/** The first routine planned after `date`, looking one week ahead. */
export function nextScheduled(schedule: WeekSchedule, routines: Routine[], date: string): UpcomingRoutine | undefined {
  for (let ahead = 1; ahead <= DAY_KEYS.length; ahead += 1) {
    const day = addDays(date, ahead);
    const routineId = scheduledRoutine(schedule, routines, day);
    if (routineId) return { date: day, dayKey: dayKeyOf(day), routineId };
  }
  return undefined;
}

/**
 * The routine the Log tab opens with: the one already being logged today (app relaunched
 * mid-session, or a routine done on another day than planned), else the one planned for the date.
 */
export function defaultRoutine(input: { schedule: WeekSchedule; routines: Routine[]; date: string; daySets: SetEntry[] }): RoutineId | null {
  const { schedule, routines, date, daySets } = input;
  const newest = daySets
    .filter((s) => !s.deleted && s.date === date && exists(routines, s.routineId))
    .reduce<SetEntry | undefined>((last, s) => (!last || s.createdAt > last.createdAt ? s : last), undefined);
  return newest?.routineId ?? scheduledRoutine(schedule, routines, date);
}

/** Routines as the week runs (Monday first), then the ones not on the schedule. */
export function inWeekOrder(routines: Routine[], schedule: WeekSchedule): Routine[] {
  const position = (r: Routine) => {
    const day = DAY_KEYS.findIndex((d) => schedule[d] === r.id);
    return day < 0 ? DAY_KEYS.length : day;
  };
  return routines.map((r, i) => ({ r, i })).sort((a, b) => position(a.r) - position(b.r) || a.i - b.i).map((x) => x.r);
}

/** The weekdays a routine is planned on. */
export const daysOf = (schedule: WeekSchedule, id: RoutineId): DayKey[] => DAY_KEYS.filter((d) => schedule[d] === id);

/** The schedule without a routine (its days become rest days). */
export function unschedule(schedule: WeekSchedule, id: RoutineId): WeekSchedule {
  return Object.fromEntries(DAY_KEYS.map((d) => [d, schedule[d] === id ? null : schedule[d]])) as WeekSchedule;
}

export const MAX_ROUTINE_TITLE = 30;

/** A routine title as it is stored: trimmed, single spaces, capped. Empty when nothing is left. */
export const cleanRoutineTitle = (title: string) => title.replace(/\s+/g, ' ').trim().slice(0, MAX_ROUTINE_TITLE).trim();

/** An id for a new routine: a slug of its title that no other routine uses ("Legs" -> legs, legs-2). */
export function newRoutineId(title: string, taken: readonly RoutineId[]): RoutineId {
  const slug =
    title
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32)
      .replace(/-+$/, '') || 'routine';
  let id = slug;
  for (let n = 2; taken.includes(id); n += 1) id = `${slug}-${n}`;
  return id;
}
