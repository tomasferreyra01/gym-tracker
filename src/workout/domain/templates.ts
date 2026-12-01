import { normalizeName } from './units';
import type { Routine, RoutineId, SetEntry } from './types';

export function addExercise(t: Routine, name: string): Routine {
  const clean = name.trim();
  if (!clean) return t;
  const key = normalizeName(clean);
  if (t.exercises.some((e) => normalizeName(e) === key)) return t;
  return { ...t, exercises: [...t.exercises, clean] };
}

export function removeExercise(t: Routine, name: string): Routine {
  const key = normalizeName(name);
  return { ...t, exercises: t.exercises.filter((e) => normalizeName(e) !== key) };
}

export function moveExercise(t: Routine, from: number, to: number): Routine {
  if (from === to || from < 0 || to < 0 || from >= t.exercises.length || to >= t.exercises.length) return t;
  const next = [...t.exercises];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return { ...t, exercises: next };
}

/**
 * Adjustments to one routine on one date (swap / extra exercise). Persisted so reloads keep
 * them; kept per routine, so a swap made on Push does not show up after switching to Pull.
 */
export interface SessionPlan {
  date: string;
  routineId: RoutineId;
  /** Extra exercises, shown after the template in the order they were added. */
  added: string[];
  /** Template exercises hidden for this session. */
  removed: string[];
  /** Replacements, shown where the template exercise they replace was. */
  swaps?: { from: string; to: string }[];
  /**
   * Sets the user decided to do today, per exercise (normalized name). Chosen on the spot, for
   * this session only: the next session starts again from what was done last time.
   */
  planned?: Record<string, number>;
}

export const MIN_PLANNED_SETS = 1;
export const MAX_PLANNED_SETS = 10;

/** A number of sets as it can be planned: a whole number from 1 to 10. */
export const clampPlannedSets = (n: number) => (Number.isFinite(n) ? Math.min(MAX_PLANNED_SETS, Math.max(MIN_PLANNED_SETS, Math.round(n))) : MIN_PLANNED_SETS);

/** Today's number of sets for one exercise, decided by the user. */
export function planSetsInPlan(plan: SessionPlan, exercise: string, count: number): SessionPlan {
  return { ...plan, planned: { ...plan.planned, [normalizeName(exercise)]: clampPlannedSets(count) } };
}

export function emptyPlan(date: string, routineId: RoutineId): SessionPlan {
  return { date, routineId, added: [], removed: [] };
}

const same = (a: string, b: string) => normalizeName(a) === normalizeName(b);

/** Replace `from` with `to` for this session only; `to` takes the place `from` had in the list. */
export function swapInPlan(plan: SessionPlan, from: string, to: string): SessionPlan {
  const name = to.trim();
  if (!name || same(from, name)) return plan;
  const swaps = plan.swaps ?? [];
  // `from` is itself a replacement (A -> B, now B -> C): the original slot gets the new name.
  if (swaps.some((s) => same(s.to, from))) {
    const back = swaps.find((s) => same(s.to, from) && same(s.from, name));
    if (back) return { ...plan, swaps: swaps.filter((s) => s !== back), removed: plan.removed.filter((e) => !same(e, name)) };
    return { ...plan, swaps: swaps.map((s) => (same(s.to, from) ? { ...s, to: name } : s)), added: plan.added.filter((e) => !same(e, name)) };
  }
  // `from` is an extra: replace it where it is.
  if (plan.added.some((e) => same(e, from))) {
    const added = plan.added.some((e) => same(e, name)) ? plan.added.filter((e) => !same(e, from)) : plan.added.map((e) => (same(e, from) ? name : e));
    return { ...plan, added, removed: plan.removed.filter((e) => !same(e, name)) };
  }
  const hidden = removeFromPlan(plan, from);
  return {
    ...hidden,
    added: hidden.added.filter((e) => !same(e, name)),
    removed: hidden.removed.filter((e) => !same(e, name)),
    swaps: [...swaps.filter((s) => !same(s.from, from)), { from, to: name }],
  };
}

export function addToPlan(plan: SessionPlan, name: string): SessionPlan {
  const shown = plan.added.some((e) => same(e, name)) || (plan.swaps ?? []).some((s) => same(s.to, name));
  return {
    ...plan,
    removed: plan.removed.filter((e) => !same(e, name)),
    added: shown ? plan.added : [...plan.added, name.trim()],
  };
}

export function removeFromPlan(plan: SessionPlan, name: string): SessionPlan {
  return {
    ...plan,
    added: plan.added.filter((e) => !same(e, name)),
    removed: plan.removed.some((e) => same(e, name)) ? plan.removed : [...plan.removed, name],
  };
}

/**
 * The exercises shown for a session: template order, minus removed ones (unless they already
 * have sets that day) with each replacement where the exercise it replaces was, plus session
 * additions and any other exercise already logged that day.
 */
export function resolveSessionExercises(template: Routine, plan: SessionPlan, daySets: SetEntry[]): string[] {
  const logged = new Set(daySets.filter((s) => !s.deleted).map((s) => normalizeName(s.exercise)));
  const removed = new Set(plan.removed.map(normalizeName));
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (name: string) => {
    const k = normalizeName(name);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(name);
  };
  for (const e of template.exercises) {
    const k = normalizeName(e);
    if (!removed.has(k) || logged.has(k)) push(e);
    for (const swap of plan.swaps ?? []) if (normalizeName(swap.from) === k) push(swap.to);
  }
  plan.added.forEach(push);
  for (const s of daySets) if (!s.deleted) push(s.exercise);
  return out;
}
