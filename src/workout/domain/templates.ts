import { normalizeName } from './units';
import type { DayTemplate, SetEntry } from './types';

export function addExercise(t: DayTemplate, name: string): DayTemplate {
  const clean = name.trim();
  if (!clean) return t;
  const key = normalizeName(clean);
  if (t.exercises.some((e) => normalizeName(e) === key)) return t;
  return { ...t, exercises: [...t.exercises, clean] };
}

export function removeExercise(t: DayTemplate, name: string): DayTemplate {
  const key = normalizeName(name);
  return { ...t, exercises: t.exercises.filter((e) => normalizeName(e) !== key) };
}

export function moveExercise(t: DayTemplate, from: number, to: number): DayTemplate {
  if (from === to || from < 0 || to < 0 || from >= t.exercises.length || to >= t.exercises.length) return t;
  const next = [...t.exercises];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return { ...t, exercises: next };
}

/** Per-date adjustments to a day's template (swap / extra exercise). Persisted so reloads keep them. */
export interface SessionPlan {
  date: string;
  added: string[];
  removed: string[];
}

export function emptyPlan(date: string): SessionPlan {
  return { date, added: [], removed: [] };
}

/** Replace `from` with `to` for this session only. */
export function swapInPlan(plan: SessionPlan, from: string, to: string): SessionPlan {
  return addToPlan(removeFromPlan(plan, from), to);
}

export function addToPlan(plan: SessionPlan, name: string): SessionPlan {
  const key = normalizeName(name);
  return {
    ...plan,
    removed: plan.removed.filter((e) => normalizeName(e) !== key),
    added: plan.added.some((e) => normalizeName(e) === key) ? plan.added : [...plan.added, name.trim()],
  };
}

export function removeFromPlan(plan: SessionPlan, name: string): SessionPlan {
  const key = normalizeName(name);
  return {
    ...plan,
    added: plan.added.filter((e) => normalizeName(e) !== key),
    removed: plan.removed.some((e) => normalizeName(e) === key) ? plan.removed : [...plan.removed, name],
  };
}

/**
 * The exercises shown for a session: template order, minus removed ones (unless they already
 * have sets that day), plus session additions and any other exercise already logged that day.
 */
export function resolveSessionExercises(template: DayTemplate, plan: SessionPlan, daySets: SetEntry[]): string[] {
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
  }
  plan.added.forEach(push);
  for (const s of daySets) if (!s.deleted) push(s.exercise);
  return out;
}
