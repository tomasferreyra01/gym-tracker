import { buildCatalog, findExisting, rankCatalog } from '../domain/catalog';
import {
  addToPlan,
  emptyPlan,
  resolveSessionExercises,
  swapInPlan,
  type SessionPlan,
} from '../domain/templates';
import type { DayKey, DayTemplate, ExercisePrefs, Side, SetEntry, Unit } from '../domain/types';
import { buildDashboard, type Dashboard } from '../domain/dashboard';
import { bySetOrder } from '../domain/sets';
import { prSetIds } from '../domain/stats';
import { convertRounded, normalizeName } from '../domain/units';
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

/** Prefill for the next set. RIR is never carried over: it describes how one set felt. */
export interface SetSuggestion {
  weight: number;
  reps: number;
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
      .sort(bySetOrder);
    return { date, sets };
  }

  const planFor = async (date: string, dayKey: DayKey): Promise<SessionPlan> => (await ports.plans.get(date, dayKey)) ?? emptyPlan(date, dayKey);

  /** Every known exercise name, the most logged first (what the picker shows before typing). */
  async function getCatalog(): Promise<string[]> {
    const sets = await ports.sets.listAll();
    return rankCatalog(buildCatalog(await ports.templates.list(), sets), sets);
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

    /** The exercises to show for a date under a day template, in order. */
    async getSession(date: string, dayKey: DayKey): Promise<string[]> {
      const templates = await ports.templates.list();
      const template = templates.find((t) => t.dayKey === dayKey)!;
      const plan = await planFor(date, dayKey);
      const daySets = await ports.sets.listByDate(date);
      return resolveSessionExercises(template, plan, daySets);
    },
    async swapExercise(date: string, dayKey: DayKey, from: string, to: string) {
      await ports.plans.save(swapInPlan(await planFor(date, dayKey), from, to));
    },
    async addExtraExercise(date: string, dayKey: DayKey, name: string) {
      await ports.plans.save(addToPlan(await planFor(date, dayKey), name));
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
    previousSession,
    getDaySets: (date: string) => ports.sets.listByDate(date),
    /** Ids of the sets that were a personal record when logged (see `prSetIds`). */
    getRecordSetIds: async (): Promise<Set<string>> => prSetIds(await ports.sets.listAll()),
    /**
     * What the Log tab shows about today for the given exercises: summary, one card per exercise
     * and the ids of the sets that were a personal record when logged (see `prSetIds`).
     */
    async getDashboard(date: string, dayKey: DayKey, exercises: string[]): Promise<Dashboard & { prIds: Set<string> }> {
      const sets = await ports.sets.listAll();
      const prIds = prSetIds(sets);
      return { ...buildDashboard({ sets, exercises, date, dayKey, prIds }), prIds };
    },

    logSet(input: LogSetInput): Promise<SetEntry> {
      const ts = now();
      // The set number is assigned by the repository inside the write transaction.
      return ports.sets.append({
        id: newId(),
        date: input.date,
        dayKey: input.dayKey,
        exercise: input.exercise,
        side: input.side,
        weight: input.weight,
        unit: input.unit,
        reps: input.reps,
        ...(input.rir !== undefined ? { rir: input.rir } : {}),
        ...(input.note ? { note: input.note } : {}),
        createdAt: ts,
        updatedAt: ts,
      });
    },
    updateSet(id: string, patch: SetPatch): Promise<SetEntry | undefined> {
      return ports.sets.update(id, now(), (cur) => {
        const next: SetEntry = { ...cur, ...patch };
        if (next.rir === undefined) delete next.rir;
        if (!next.note) delete next.note;
        return next;
      });
    },
    deleteSet: (id: string) => ports.sets.softDelete(id, now()),

    /**
     * Prefill for the next set on `side`, from the first of these that exists:
     * 1. today's set with the same number on the other side (the right arm mirrors the left);
     * 2. the last set today on the same side;
     * 3. the first set of the previous session on that side, else that session's first set.
     * Weight is converted if the unit changed.
     */
    async suggestNext(date: string, exercise: string, side: Side, unit: Unit): Promise<SetSuggestion | undefined> {
      const today = await exerciseSetsOn(date, exercise);
      const sameSide = today.filter((s) => s.side === side);
      const otherSide = side === 'both' ? [] : today.filter((s) => s.side !== side && s.side !== 'both');
      let source: SetEntry | undefined = otherSide[sameSide.length] ?? sameSide[sameSide.length - 1];
      if (!source) {
        const prev = await previousSession(exercise, date);
        const prevSide = prev?.sets.filter((s) => s.side === side) ?? [];
        source = (prevSide.length ? prevSide : (prev?.sets ?? []))[0];
      }
      if (!source) return undefined;
      return { weight: convertRounded(source.weight, source.unit, unit), reps: source.reps };
    },
  };
}

export type WorkoutService = ReturnType<typeof createWorkoutService>;
