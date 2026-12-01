import { bySetOrder, mainSets } from './sets';
import type { SetEntry, Unit } from './types';
import { normalizeName, toKg } from './units';

/** Epley estimated one-rep max. Returns the weight itself for a single. */
export function epley1RM(weight: number, reps: number): number {
  if (reps <= 0 || weight <= 0) return 0;
  if (reps === 1) return weight;
  return weight * (1 + reps / 30);
}

export function setVolumeKg(s: Pick<SetEntry, 'weight' | 'unit' | 'reps'>): number {
  return toKg(s.weight, s.unit) * s.reps;
}

/** Above this many reps the Epley estimate drifts too far from a real single to call it a record. */
export const E1RM_MAX_REPS = 12;

/** Estimated 1RM in kg; 0 when the set cannot give one (no weight, no reps, or too many reps). */
export function setE1rmKg(s: Pick<SetEntry, 'weight' | 'unit' | 'reps'>): number {
  return s.reps > E1RM_MAX_REPS ? 0 : epley1RM(toKg(s.weight, s.unit), s.reps);
}

const live = (sets: SetEntry[]) => sets.filter((s) => !s.deleted);

/** Monday (YYYY-MM-DD) of the ISO week containing the given date. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const offset = (dt.getUTCDay() + 6) % 7; // Mon=0
  dt.setUTCDate(dt.getUTCDate() - offset);
  return dt.toISOString().slice(0, 10);
}

export interface WeeklyVolume {
  weekStart: string;
  volumeKg: number;
}

/** Total kg x reps per week (Monday start), ascending, drops included. Optionally limited to one exercise. */
export function weeklyVolume(sets: SetEntry[], exercise?: string): WeeklyVolume[] {
  const wanted = exercise ? normalizeName(exercise) : undefined;
  const totals = new Map<string, number>();
  for (const s of live(sets)) {
    if (wanted && normalizeName(s.exercise) !== wanted) continue;
    const wk = weekStart(s.date);
    totals.set(wk, (totals.get(wk) ?? 0) + setVolumeKg(s));
  }
  return [...totals.entries()]
    .map(([ws, volumeKg]) => ({ weekStart: ws, volumeKg }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

export interface PersonalRecord {
  /** id of the set that holds the record */
  id: string;
  exercise: string;
  date: string;
  weightKg: number;
  reps: number;
  e1rmKg: number;
}

/**
 * Ids of the sets that were a personal record when they were logged: a better estimated 1RM than
 * every earlier set of the exercise or, for a set without weight, more reps than every earlier
 * bodyweight set. The sets of an exercise's first day are never records: there was nothing to beat.
 * Drops are done tired and with less weight on purpose: they neither set a record nor count as one.
 */
export function prSetIds(sets: SetEntry[]): Set<string> {
  const ordered = mainSets(sets).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt || a.setNumber - b.setNumber);
  const tracks = new Map<string, { best: number; since: string }>();
  const ids = new Set<string>();
  for (const s of ordered) {
    const weighted = s.weight > 0;
    const score = weighted ? setE1rmKg(s) : s.reps;
    if (score <= 0) continue;
    const key = `${weighted ? 'w' : 'bw'}|${normalizeName(s.exercise)}`;
    const track = tracks.get(key);
    if (!track) {
      tracks.set(key, { best: score, since: s.date });
      continue;
    }
    if (score > track.best) {
      if (track.since < s.date) ids.add(s.id);
      track.best = score;
    }
  }
  return ids;
}

export interface ExerciseSession {
  date: string;
  /** Heaviest weight of the session in kg. */
  topWeightKg: number;
  /** Best estimated 1RM of the session in kg; null when no set of the session can give one. */
  e1rmKg: number | null;
  /** Most reps in one set of the session. */
  topReps: number;
}

/** Per-session series (ascending by date) for one exercise, ready to chart. Main segments only. */
export function exerciseSeries(sets: SetEntry[], exercise: string): ExerciseSession[] {
  const wanted = normalizeName(exercise);
  const byDate = new Map<string, ExerciseSession>();
  for (const s of mainSets(sets)) {
    if (normalizeName(s.exercise) !== wanted) continue;
    const w = toKg(s.weight, s.unit);
    const cur = byDate.get(s.date) ?? { date: s.date, topWeightKg: 0, e1rmKg: null, topReps: 0 };
    cur.topWeightKg = Math.max(cur.topWeightKg, w);
    const e1rm = setE1rmKg(s);
    if (e1rm > 0) cur.e1rmKg = Math.max(cur.e1rmKg ?? 0, e1rm);
    cur.topReps = Math.max(cur.topReps, s.reps);
    byDate.set(s.date, cur);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export interface RepsAtWeight {
  /** The weight as it was logged, in its own unit: 135 lb stays 135 lb whatever unit is displayed. */
  weight: number;
  unit: Unit;
  weightKg: number;
  reps: number;
  date: string;
}

export interface ExerciseRecords {
  /** Best estimated 1RM, from sets of at most E1RM_MAX_REPS reps. */
  bestE1rm?: PersonalRecord;
  heaviest?: PersonalRecord;
  /** Most reps in one set, whatever the weight; the only record a bodyweight exercise has. */
  mostReps?: { reps: number; weightKg: number; date: string };
  /** Best reps at each distinct logged weight, heaviest first. */
  repsAtWeight: RepsAtWeight[];
}

/** All-time records for one exercise. Sets without reps and the drops of a drop set are ignored. */
export function exerciseRecords(sets: SetEntry[], exercise: string): ExerciseRecords {
  const wanted = normalizeName(exercise);
  let bestE1rm: PersonalRecord | undefined;
  let heaviest: PersonalRecord | undefined;
  let mostReps: ExerciseRecords['mostReps'];
  const atWeight = new Map<string, RepsAtWeight>();
  for (const s of mainSets(sets)) {
    if (normalizeName(s.exercise) !== wanted || s.reps <= 0) continue;
    const weightKg = toKg(s.weight, s.unit);
    if (!mostReps || s.reps > mostReps.reps || (s.reps === mostReps.reps && weightKg > mostReps.weightKg)) {
      mostReps = { reps: s.reps, weightKg, date: s.date };
    }
    if (s.weight <= 0) continue; // bodyweight: no weight-based record
    const rec: PersonalRecord = { id: s.id, exercise: s.exercise, date: s.date, weightKg, reps: s.reps, e1rmKg: setE1rmKg(s) };
    if (rec.e1rmKg > 0 && (!bestE1rm || rec.e1rmKg > bestE1rm.e1rmKg)) bestE1rm = rec;
    if (!heaviest || weightKg > heaviest.weightKg || (weightKg === heaviest.weightKg && s.reps > heaviest.reps)) heaviest = rec;
    // Keyed by what was typed, so a converted value never shows up as "134.9 lb".
    const key = `${s.unit}|${s.weight}`;
    const cur = atWeight.get(key);
    if (!cur || s.reps > cur.reps) atWeight.set(key, { weight: s.weight, unit: s.unit, weightKg, reps: s.reps, date: s.date });
  }
  return { bestE1rm, heaviest, mostReps, repsAtWeight: [...atWeight.values()].sort((a, b) => b.weightKg - a.weightKg) };
}

/** Exercise names (first-seen spelling) ordered by number of live sets, most logged first. */
export function exercisesByUsage(sets: SetEntry[]): string[] {
  const counts = new Map<string, { name: string; n: number }>();
  for (const s of mainSets(sets)) {
    const key = normalizeName(s.exercise);
    const cur = counts.get(key) ?? { name: s.exercise, n: 0 };
    cur.n += 1;
    counts.set(key, cur);
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((c) => c.name);
}

export interface SessionGroup {
  date: string;
  /** the routine of the day's first set */
  routineId: SetEntry['routineId'];
  exercises: { exercise: string; sets: SetEntry[] }[];
}

/** History view model: sessions newest first, exercises in logging order, sets by side/number. */
export function groupSessions(sets: SetEntry[]): SessionGroup[] {
  const byDate = new Map<string, SetEntry[]>();
  for (const s of live(sets)) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
  return [...byDate.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, day]) => {
      const ordered = [...day].sort((a, b) => a.createdAt - b.createdAt);
      const exercises = new Map<string, { exercise: string; sets: SetEntry[] }>();
      for (const s of ordered) {
        const key = normalizeName(s.exercise);
        const g = exercises.get(key) ?? { exercise: s.exercise, sets: [] };
        g.sets.push(s);
        exercises.set(key, g);
      }
      for (const g of exercises.values()) g.sets.sort(bySetOrder);
      return { date, routineId: ordered[0].routineId, exercises: [...exercises.values()] };
    });
}
