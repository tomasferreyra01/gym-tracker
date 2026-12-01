/** A weekday. It says when something happened, never which routine it is. */
export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export const DAY_KEYS: readonly DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** Identity of a routine: `push`, `pull`… for the seeded ones, a generated slug for the rest. */
export type RoutineId = string;
/** What a routine id may look like, here and in the Sheet (see `invalidField` in Code.gs). */
export const ROUTINE_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

export type Unit = 'kg' | 'lb';
export type Side = 'both' | 'left' | 'right';

/** One record per set. Stable shape: the future xlsx import and the Sheet sync map 1:1 onto it. */
export interface SetEntry {
  id: string;
  /** YYYY-MM-DD (local date) */
  date: string;
  /** the weekday of `date`; kept for the Sheet and the calendar, it never selects a routine */
  dayKey: DayKey;
  /** the routine the set was logged under: what "the previous session" is matched on */
  routineId: RoutineId;
  exercise: string;
  setNumber: number;
  /**
   * Position inside a drop set: absent or 0 for the main segment, 1..n for the segments done
   * right after it with less weight. A drop shares its main segment's date, exercise, side and
   * `setNumber`; together they count as one set.
   */
  drop?: number;
  side: Side;
  weight: number;
  unit: Unit;
  reps: number;
  rir?: number;
  note?: string;
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

/** A named list of exercises (Push, Pull…). When it is done is the weekly order's business. */
export interface Routine {
  id: RoutineId;
  title: string;
  exercises: string[];
}

/**
 * The routines of a training week in the order they are done, each at most once. Every Monday
 * starts again from the first. Kept on the device, not synced.
 */
export type WeeklyOrder = RoutineId[];

export interface ExercisePrefs {
  /** normalized exercise key */
  key: string;
  name: string;
  unit: Unit;
  unilateral: boolean;
}
