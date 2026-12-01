import type { SetEntry } from './types';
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

export function setE1rmKg(s: Pick<SetEntry, 'weight' | 'unit' | 'reps'>): number {
  return epley1RM(toKg(s.weight, s.unit), s.reps);
}

const live = (sets: SetEntry[]) => sets.filter((s) => !s.deleted);

export interface TopSet {
  exercise: string;
  date: string;
  weightKg: number;
  reps: number;
  e1rmKg: number;
}

/**
 * Best set (by e1RM, ties by weight) for each exercise on each date, normalized to kg.
 * Sorted by exercise key, then date ascending.
 */
export function topSetPerExercisePerDate(sets: SetEntry[]): TopSet[] {
  const best = new Map<string, TopSet>();
  for (const s of live(sets)) {
    const key = `${normalizeName(s.exercise)}|${s.date}`;
    const cand: TopSet = {
      exercise: s.exercise,
      date: s.date,
      weightKg: toKg(s.weight, s.unit),
      reps: s.reps,
      e1rmKg: setE1rmKg(s),
    };
    const cur = best.get(key);
    if (!cur || cand.e1rmKg > cur.e1rmKg || (cand.e1rmKg === cur.e1rmKg && cand.weightKg > cur.weightKg)) {
      best.set(key, cand);
    }
  }
  return [...best.values()].sort(
    (a, b) =>
      normalizeName(a.exercise).localeCompare(normalizeName(b.exercise)) || a.date.localeCompare(b.date),
  );
}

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

/** Total kg x reps per week (Monday start), ascending. Optionally limited to one exercise. */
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
  exercise: string;
  date: string;
  weightKg: number;
  reps: number;
  e1rmKg: number;
}

/**
 * Chronological PR progression per exercise: every set that strictly beat the previous
 * best e1RM for that exercise. Within one date, sets are considered in setNumber order.
 */
export function detectPRs(sets: SetEntry[]): PersonalRecord[] {
  const ordered = [...live(sets)].sort(
    (a, b) => a.date.localeCompare(b.date) || a.setNumber - b.setNumber || a.createdAt - b.createdAt,
  );
  const bestByEx = new Map<string, number>();
  const prs: PersonalRecord[] = [];
  for (const s of ordered) {
    const key = normalizeName(s.exercise);
    const e1rm = setE1rmKg(s);
    if (e1rm <= 0) continue;
    if (e1rm > (bestByEx.get(key) ?? 0)) {
      bestByEx.set(key, e1rm);
      prs.push({ exercise: s.exercise, date: s.date, weightKg: toKg(s.weight, s.unit), reps: s.reps, e1rmKg: e1rm });
    }
  }
  return prs;
}

/** Would this candidate set beat the best e1RM among existing sets of the same exercise? */
export function isPR(candidate: Pick<SetEntry, 'exercise' | 'weight' | 'unit' | 'reps'>, history: SetEntry[]): boolean {
  const key = normalizeName(candidate.exercise);
  const e1rm = setE1rmKg(candidate);
  if (e1rm <= 0) return false;
  let best = 0;
  for (const s of live(history)) {
    if (normalizeName(s.exercise) === key) best = Math.max(best, setE1rmKg(s));
  }
  return e1rm > best;
}
