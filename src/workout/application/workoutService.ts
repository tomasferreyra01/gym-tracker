import { buildCatalog, findExisting } from '../domain/catalog';
import {
  addToPlan,
  emptyPlan,
  removeFromPlan,
  resolveSessionExercises,
  swapInPlan,
  type SessionPlan,
} from '../domain/templates';
import type { DayKey, DayTemplate, ExercisePrefs, Side, SetEntry, Unit } from '../domain/types';
import { convertWeight, normalizeName, roundToStep, weightStep } from '../domain/units';
import type { Ports } from './ports';

export interface WorkoutDeps {
  now: () => number;
  newId: () => string;
}

export interface LogSetInput {
  date: string;
  dayKey: DayKey;
  exercise: string;
  side: Side;
  weight: number;
  unit: Unit;
  reps: number;
  rir?: number;
  note?: string;
}

export type SetPatch = Partial<Pick<SetEntry, 'weight' | 'unit' | 'reps' | 'rir' | 'note' | 'side'>>;

export interface SetSuggestion {
  weight: number;
  reps: number;
  rir?: number;
}

const sameExercise = (a: string, b: string) => normalizeName(a) === normalizeName(b);

export function createWorkoutService(ports: Ports, deps: Partial<WorkoutDeps> = {}) {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => crypto.randomUUID());

  async function exerciseSetsOn(date: string, exercise: string): Promise<SetEntry[]> {
    return (await ports.sets.listByDate(date)).filter((s) => sameExercise(s.exercise, exercise));
  }

  async function previousSession(exercise: string, beforeDate: string): Promise<{ date: string; sets: SetEntry[] } | undefined> {
    const all = (await ports.sets.listAll()).filter((s) => sameExercise(s.exercise, exercise) && s.date < beforeDate);
    if (!all.length) return undefined;
    const date = all.reduce((m, s) => (s.date > m ? s.date : m), all[0].date);
    const sets = all
      .filter((s) => s.date === date)
      .sort((a, b) => a.setNumber - b.setNumber || a.createdAt - b.createdAt);
    return { date, sets };
  }

  async function getCatalog(): Promise<string[]> {
    return buildCatalog(await ports.templates.list(), await ports.sets.listAll());
  }
  async function getPrefs(exercise: string): Promise<ExercisePrefs> {
    const key = normalizeName(exercise);
    return (await ports.prefs.get(key)) ?? { key, name: exercise, unit: 'kg', unilateral: false };
  }

  return {
    // ---- templates & sessions ----
    getTemplates: () => ports.templates.list(),
    saveTemplate: (t: DayTemplate) => ports.templates.save(t),
    resetTemplate: (k: DayKey) => ports.templates.reset(k),

    async getSession(date: string, dayKey: DayKey): Promise<{ exercises: string[]; plan: SessionPlan }> {
      const templates = await ports.templates.list();
      const template = templates.find((t) => t.dayKey === dayKey)!;
      const plan = (await ports.plans.get(date)) ?? emptyPlan(date);
      const daySets = await ports.sets.listByDate(date);
      return { exercises: resolveSessionExercises(template, plan, daySets), plan };
    },
    async swapExercise(date: string, from: string, to: string) {
      const plan = (await ports.plans.get(date)) ?? emptyPlan(date);
      await ports.plans.save(swapInPlan(plan, from, to));
    },
    async addExtraExercise(date: string, name: string) {
      const plan = (await ports.plans.get(date)) ?? emptyPlan(date);
      await ports.plans.save(addToPlan(plan, name));
    },
    async removeFromSession(date: string, name: string) {
      const plan = (await ports.plans.get(date)) ?? emptyPlan(date);
      await ports.plans.save(removeFromPlan(plan, name));
    },

    // ---- catalog & prefs ----
    getCatalog,
    /** Canonical catalog spelling if one already exists (avoids "Jalon uni" vs "Jalón uni" duplicates). */
    async canonicalName(name: string): Promise<string> {
      const clean = name.trim();
      return findExisting(await getCatalog(), clean) ?? clean;
    },
    getPrefs,
    async savePrefs(exercise: string, patch: Partial<Pick<ExercisePrefs, 'unit' | 'unilateral'>>): Promise<ExercisePrefs> {
      const next = { ...(await getPrefs(exercise)), ...patch, name: exercise };
      await ports.prefs.save(next);
      return next;
    },

    // ---- sets ----
    exerciseSetsOn,
    previousSession,
    getDaySets: (date: string) => ports.sets.listByDate(date),

    async logSet(input: LogSetInput): Promise<SetEntry> {
      const existing = (await exerciseSetsOn(input.date, input.exercise)).filter((s) => s.side === input.side);
      const ts = now();
      const set: SetEntry = {
        id: newId(),
        date: input.date,
        dayKey: input.dayKey,
        exercise: input.exercise,
        setNumber: existing.reduce((m, s) => Math.max(m, s.setNumber), 0) + 1,
        side: input.side,
        weight: input.weight,
        unit: input.unit,
        reps: input.reps,
        ...(input.rir !== undefined ? { rir: input.rir } : {}),
        ...(input.note ? { note: input.note } : {}),
        createdAt: ts,
        updatedAt: ts,
      };
      await ports.sets.save(set);
      return set;
    },
    async updateSet(id: string, patch: SetPatch): Promise<SetEntry | undefined> {
      const cur = await ports.sets.get(id);
      if (!cur || cur.deleted) return undefined;
      const next: SetEntry = { ...cur, ...patch, updatedAt: now() };
      if (next.rir === undefined) delete next.rir;
      if (!next.note) delete next.note;
      await ports.sets.save(next);
      return next;
    },
    deleteSet: (id: string) => ports.sets.softDelete(id, now()),

    /**
     * Prefill for the next set: last set today on the same side, else the matching set of the
     * previous session, else that session's last set. Weight is converted if the unit changed.
     */
    async suggestNext(date: string, exercise: string, side: Side, unit: Unit): Promise<SetSuggestion | undefined> {
      const today = (await exerciseSetsOn(date, exercise)).filter((s) => s.side === side);
      const last = today[today.length - 1];
      let source: SetEntry | undefined = last;
      if (!source) {
        const prev = await previousSession(exercise, date);
        const prevSide = prev?.sets.filter((s) => s.side === side) ?? [];
        const pool = prevSide.length ? prevSide : (prev?.sets ?? []);
        source = pool.find((s) => s.setNumber === 1) ?? pool[0];
      }
      if (!source) return undefined;
      const w =
        source.unit === unit ? source.weight : roundToStep(convertWeight(source.weight, source.unit, unit), weightStep(unit));
      return { weight: w, reps: source.reps, rir: source.rir };
    },
  };
}

export type WorkoutService = ReturnType<typeof createWorkoutService>;
