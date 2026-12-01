export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri';
export const DAY_KEYS: readonly DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

export type Unit = 'kg' | 'lb';
export type Side = 'both' | 'left' | 'right';

/** One record per set. Stable shape: the future xlsx import and the Sheet sync map 1:1 onto it. */
export interface SetEntry {
  id: string;
  /** YYYY-MM-DD (local date) */
  date: string;
  dayKey: DayKey;
  exercise: string;
  setNumber: number;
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

export interface DayTemplate {
  dayKey: DayKey;
  title: string;
  exercises: string[];
}

export interface ExercisePrefs {
  /** normalized exercise key */
  key: string;
  name: string;
  unit: Unit;
  unilateral: boolean;
}
