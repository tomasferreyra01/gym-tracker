import { buildCatalog, findExisting, rankCatalog } from '../domain/catalog';
import {
  addToPlan,
  emptyPlan,
  planSetsInPlan,
  resolveSessionExercises,
  swapInPlan,
  type SessionPlan,
} from '../domain/templates';
import type { ExercisePrefs, Routine, RoutineId, Side, SetEntry, Unit, WeeklyOrder } from '../domain/types';
import { dayKeyOf } from '../domain/dates';
import { cleanRoutineTitle, newRoutineId } from '../domain/routines';
import { defaultRoutine, doneThisWeek, removeFromOrder, suggestedRoutine, weekEnd, weekStart } from '../domain/weeklyOrder';
import { buildDashboard, type Dashboard } from '../domain/dashboard';
import { bySetOrder, mainSets } from '../domain/sets';
import { prSetIds } from '../domain/stats';
import { convertRounded, dropWeight, normalizeName } from '../domain/units';
import type { Ports } from './ports';

export interface DayPlan {
  routines: Routine[];
  order: WeeklyOrder;
  done: ReadonlySet<RoutineId>;
  suggested: RoutineId | null;
  routineId: RoutineId | null;
}

export interface WorkoutDeps {
  now: () => number;
  newId: () => string;
}

export interface LogSetInput {
  date: string;
  /** the routine being logged; the weekday is derived from `date` */
  routineId: RoutineId;
  exercise: string;
  side: Side;
  weight: number;
  unit: Unit;
  reps: number;
  rir?: number;
  note?: string;
}

/** A drop segment as typed: everything else comes from the set it is added to. */
export type LogDropInput = Pick<LogSetInput, 'weight' | 'unit' | 'reps' | 'rir' | 'note'>;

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

  const planFor = async (date: string, routineId: RoutineId): Promise<SessionPlan> => (await ports.plans.get(date, routineId)) ?? emptyPlan(date, routineId);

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
    // ---- routines, weekly order & sessions ----
    getRoutines: () => ports.templates.list(),
    saveRoutine: (r: Routine) => ports.templates.save(r),
    resetRoutine: (id: RoutineId) => ports.templates.reset(id),
    /** A new, empty routine with an id of its own; undefined when the title is blank. */
    async createRoutine(title: string): Promise<Routine | undefined> {
      const clean = cleanRoutineTitle(title);
      if (!clean) return undefined;
      const taken = (await ports.templates.list()).map((r) => r.id);
      const routine: Routine = { id: newRoutineId(clean, taken), title: clean, exercises: [] };
      await ports.templates.save(routine);
      return routine;
    },
    /** Removes a routine, also from the weekly order. Its logged sets stay in History and Progress. */
    async deleteRoutine(id: RoutineId): Promise<WeeklyOrder> {
      const order = removeFromOrder(await ports.weeklyOrder.load(), id);
      await ports.weeklyOrder.save(order);
      await ports.templates.remove(id);
      return order;
    },
    getWeeklyOrder: () => ports.weeklyOrder.load(),
    saveWeeklyOrder: (order: WeeklyOrder) => ports.weeklyOrder.save(order),

    /**
     * What the Log tab starts from on a date: the routines, the weekly order, the routines done
     * in the week of `date`, the one suggested next (null once the week is complete or without an
     * order) and the routine to open (the one being logged today, else the suggested one).
     */
    async getDayPlan(date: string): Promise<DayPlan> {
      const [routines, order, sets] = await Promise.all([
        ports.templates.list(),
        ports.weeklyOrder.load(),
        ports.sets.listBetween(weekStart(date), weekEnd(date)),
      ]);
      const done = doneThisWeek(sets, date);
      return { routines, order, done, suggested: suggestedRoutine(order, routines, done), routineId: defaultRoutine({ order, routines, date, sets }) };
    },

    /** The exercises to show for a date under a routine, in order (none for an unknown routine). */
    async getSession(date: string, routineId: RoutineId): Promise<string[]> {
      const routine = (await ports.templates.list()).find((r) => r.id === routineId);
      if (!routine) return [];
      const plan = await planFor(date, routineId);
      const daySets = await ports.sets.listByDate(date);
      return resolveSessionExercises(routine, plan, daySets);
    },
    async swapExercise(date: string, routineId: RoutineId, from: string, to: string) {
      await ports.plans.save(swapInPlan(await planFor(date, routineId), from, to));
    },
    async addExtraExercise(date: string, routineId: RoutineId, name: string) {
      await ports.plans.save(addToPlan(await planFor(date, routineId), name));
    },
    /**
     * How many sets of an exercise the user means to do in this session (1 to 10). It belongs to
     * the date and routine, like a swap: the next session starts from what was done last time.
     */
    async setPlannedSets(date: string, routineId: RoutineId, exercise: string, count: number) {
      await ports.plans.save(planSetsInPlan(await planFor(date, routineId), exercise, count));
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
    /**
     * What the Log tab shows about today for the given exercises: summary, one card per exercise
     * and the ids of the sets that were a personal record when logged (see `prSetIds`).
     */
    async getDashboard(date: string, routineId: RoutineId, exercises: string[]): Promise<Dashboard & { prIds: Set<string> }> {
      const [sets, plan] = await Promise.all([ports.sets.listAll(), planFor(date, routineId)]);
      const prIds = prSetIds(sets);
      return { ...buildDashboard({ sets, exercises, date, routineId, prIds, chosen: plan.planned }), prIds };
    },

    logSet(input: LogSetInput): Promise<SetEntry> {
      const ts = now();
      // The set number is assigned by the repository inside the write transaction.
      return ports.sets.append({
        id: newId(),
        date: input.date,
        dayKey: dayKeyOf(input.date),
        routineId: input.routineId,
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
    /**
     * Adds a drop segment to the set `parentId` belongs to. The repository gives it that set's
     * number and side and the next drop position, inside the write transaction. Undefined when
     * the set is gone or already has as many drops as the Sheet accepts.
     */
    logDrop(parentId: string, input: LogDropInput): Promise<SetEntry | undefined> {
      const ts = now();
      return ports.sets.appendDrop(parentId, {
        id: newId(),
        weight: input.weight,
        unit: input.unit,
        reps: input.reps,
        ...(input.rir !== undefined ? { rir: input.rir } : {}),
        ...(input.note ? { note: input.note } : {}),
        createdAt: ts,
        updatedAt: ts,
      });
    },
    /** Prefill for a drop after `previous`: about 20% lighter, the same reps. */
    suggestDrop(previous: Pick<SetEntry, 'weight' | 'unit' | 'reps'>): SetSuggestion {
      return { weight: dropWeight(previous.weight, previous.unit), reps: previous.reps };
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
     * Weight is converted if the unit changed. Only main segments are looked at: the next set
     * starts from what the last one started with, not from the weight a drop ended on.
     */
    async suggestNext(date: string, exercise: string, side: Side, unit: Unit): Promise<SetSuggestion | undefined> {
      const today = mainSets(await exerciseSetsOn(date, exercise));
      const sameSide = today.filter((s) => s.side === side);
      const otherSide = side === 'both' ? [] : today.filter((s) => s.side !== side && s.side !== 'both');
      let source: SetEntry | undefined = otherSide[sameSide.length] ?? sameSide[sameSide.length - 1];
      if (!source) {
        const prev = mainSets((await previousSession(exercise, date))?.sets ?? []);
        const prevSide = prev.filter((s) => s.side === side);
        source = (prevSide.length ? prevSide : prev)[0];
      }
      if (!source) return undefined;
      return { weight: convertRounded(source.weight, source.unit, unit), reps: source.reps };
    },
  };
}

export type WorkoutService = ReturnType<typeof createWorkoutService>;
