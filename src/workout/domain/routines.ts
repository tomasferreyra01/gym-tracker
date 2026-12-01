import type { RoutineId } from './types';

/**
 * What a weekday meant while routines were identified by the day they were done on (before
 * storage v5 / sync protocol 3). Data from back then is given its routine through this table,
 * whatever the weekly order says today.
 */
const LEGACY_ROUTINE_BY_DAY: ReadonlyMap<unknown, RoutineId> = new Map([
  ['mon', 'push'],
  ['tue', 'pull'],
  ['wed', 'squat'],
  ['thu', 'upper'],
  ['fri', 'hamstring'],
]);

export const legacyRoutineId = (dayKey: unknown): RoutineId | undefined => LEGACY_ROUTINE_BY_DAY.get(dayKey);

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
