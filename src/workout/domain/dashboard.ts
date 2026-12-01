import { addDays } from './dates';
import { bySetOrder, groupSets, mainSets, setLabels, type SetGroup } from './sets';
import { epley1RM, exerciseSeries, setVolumeKg, type SessionGroup } from './stats';
import type { RoutineId, SetEntry } from './types';
import { normalizeName, toKg } from './units';

const live = (sets: SetEntry[]) => sets.filter((s) => !s.deleted);
const sameName = (a: string, b: string) => normalizeName(a) === normalizeName(b);

/** Sets to aim for when an exercise has no earlier session to copy. */
export const DEFAULT_PLANNED_SETS = 3;

/**
 * Sets planned for an exercise today: the number the user chose today, else as many as its
 * previous session had, else the default. It is never below the sets already done: an extra set
 * raises the plan with it, so the count never reads 4/3.
 */
export function plannedSets(previousSession: SetEntry[] | undefined, chosen?: number, done = 0): number {
  const before = previousSession ? mainSets(previousSession).length : 0;
  const plan = chosen !== undefined && chosen > 0 ? chosen : before > 0 ? before : DEFAULT_PLANNED_SETS;
  return Math.max(plan, done);
}

/** The sets of the most recent day before `beforeDate` on which the exercise was logged. */
export function previousExerciseSession(sets: SetEntry[], exercise: string, beforeDate: string): SetEntry[] {
  const earlier = live(sets).filter((s) => sameName(s.exercise, exercise) && s.date < beforeDate);
  const date = earlier.reduce((m, s) => (s.date > m ? s.date : m), '');
  return earlier.filter((s) => s.date === date).sort(bySetOrder);
}

export type Trend = 'up' | 'flat' | 'down';

/** A change within this fraction of the earlier value counts as no change. */
export const TREND_THRESHOLD = 0.01;

/** Relative change from `previous` to `current`; undefined when there is nothing to compare with. */
export function relativeChange(previous: number, current: number): number | undefined {
  return previous > 0 ? (current - previous) / previous : undefined;
}

export function classifyTrend(previous: number, current: number, threshold = TREND_THRESHOLD): Trend | undefined {
  const change = relativeChange(previous, current);
  if (change === undefined) return undefined;
  return change > threshold ? 'up' : change < -threshold ? 'down' : 'flat';
}

export type SparkMetric = 'e1rm' | 'weight' | 'reps';

export interface Sparkline {
  /** what the values are: estimated 1RM in kg, top weight in kg, or most reps in a set */
  metric: SparkMetric;
  /** one value per session, oldest first */
  values: number[];
}

export const SPARK_SESSIONS = 8;

/**
 * The last sessions of an exercise as one number each. Estimated 1RM when every session in the
 * window has one; top weight when some session was all high-rep sets (mixing the two scales would
 * draw a cliff that never happened); most reps for a bodyweight exercise.
 */
export function sparkline(sets: SetEntry[], exercise: string, max = SPARK_SESSIONS): Sparkline {
  const sessions = exerciseSeries(sets, exercise).slice(-max);
  if (!sessions.some((s) => s.topWeightKg > 0)) return { metric: 'reps', values: sessions.map((s) => s.topReps) };
  if (sessions.every((s) => s.e1rmKg !== null)) return { metric: 'e1rm', values: sessions.map((s) => s.e1rmKg!) };
  return { metric: 'weight', values: sessions.map((s) => s.topWeightKg) };
}

/** Direction of the latest session against the one before it. */
export function sparkTrend(values: number[]): Trend | undefined {
  return values.length < 2 ? undefined : classifyTrend(values[values.length - 2], values[values.length - 1]);
}

/** How strong one set was, to compare it with another set of the same exercise. */
export function setScore(s: Pick<SetEntry, 'weight' | 'unit' | 'reps'>): number {
  return s.weight > 0 ? epley1RM(toKg(s.weight, s.unit), s.reps) : s.reps;
}

export interface SetComparison {
  /** "1", "L2": position among the sets of the same side */
  label: string;
  today?: SetEntry;
  previous?: SetEntry;
  trend?: Trend;
}

/** Today's sets next to the previous session's, paired by side and position (main segments). */
export function compareSets(today: SetEntry[], previous: SetEntry[]): SetComparison[] {
  const rows = new Map<string, SetComparison>();
  const place = (sets: SetEntry[], slot: 'today' | 'previous') => {
    const labels = setLabels(sets);
    for (const s of mainSets(sets).sort(bySetOrder)) {
      const label = labels.get(s.id);
      if (!label) continue;
      rows.set(label, { ...(rows.get(label) ?? { label }), [slot]: s });
    }
  };
  place(previous, 'previous');
  place(today, 'today');
  return [...rows.values()]
    .map((r) => ({ ...r, trend: r.today && r.previous ? classifyTrend(setScore(r.previous), setScore(r.today)) : undefined }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

export interface ExerciseCard {
  exercise: string;
  planned: number;
  done: number;
  /** sets logged reached the plan (`done >= planned`, and at least one set) */
  complete: boolean;
  spark: Sparkline;
  trend?: Trend;
  /** sets logged today that were a personal record */
  prCount: number;
}

export interface TodaySummary {
  setsDone: number;
  setsPlanned: number;
  /** 0..1, never above 1 even with extra sets */
  progress: number;
  volumeKg: number;
  /**
   * Volume change against the previous session of the same routine, like for like: the sets
   * done so far against the same number of sets of the same exercises last time. Undefined when
   * there is nothing comparable yet.
   */
  volumeChange?: number;
  prCount: number;
  /** createdAt of the first and the latest set today */
  startedAt?: number;
  lastSetAt?: number;
}

export interface Dashboard {
  summary: TodaySummary;
  cards: ExerciseCard[];
}

/**
 * The most recent date before `beforeDate` on which a routine was logged, whatever weekday that
 * was: moving a routine to another day keeps its history.
 */
export function previousRoutineDate(sets: SetEntry[], routineId: RoutineId, beforeDate: string): string | undefined {
  const date = live(sets).reduce((m, s) => (s.routineId === routineId && s.date < beforeDate && s.date > m ? s.date : m), '');
  return date || undefined;
}

const volume = (sets: SetEntry[]) => sets.reduce((sum, s) => sum + setVolumeKg(s), 0);
/** A set with its drops: every segment moved weight. */
const groupVolume = (groups: SetGroup[]) => groups.reduce((sum, g) => sum + volume([g.main, ...g.drops]), 0);

/**
 * Like-for-like volume change: for every exercise done today that was also done in the baseline
 * session, today's sets against the first as many sets back then. Mid-session this answers "am I
 * ahead of last time?" instead of comparing a half-finished day with a finished one. A set counts
 * with its drops on both sides.
 */
export function volumeChange(todaySets: SetEntry[], baselineSets: SetEntry[]): number | undefined {
  const byName = (sets: SetEntry[]) => {
    const groups = new Map<string, SetEntry[]>();
    for (const s of live(sets)) groups.set(normalizeName(s.exercise), [...(groups.get(normalizeName(s.exercise)) ?? []), s]);
    return new Map([...groups].map(([name, mine]) => [name, groupSets(mine)]));
  };
  const before = byName(baselineSets);
  let now = 0;
  let then = 0;
  for (const [name, sets] of byName(todaySets)) {
    const matched = before.get(name);
    if (!matched) continue;
    now += groupVolume(sets);
    then += groupVolume(matched.slice(0, sets.length));
  }
  return relativeChange(then, now);
}

/** Everything the Log tab shows about today beyond the sets themselves. */
export function buildDashboard(input: {
  sets: SetEntry[];
  exercises: string[];
  date: string;
  routineId: RoutineId;
  prIds: ReadonlySet<string>;
  /** sets chosen for today per exercise (normalized name), see `SessionPlan.planned` */
  chosen?: Readonly<Record<string, number>>;
}): Dashboard {
  const { exercises, date, routineId, prIds, chosen = {} } = input;
  const sets = live(input.sets);
  const today = sets.filter((s) => s.date === date);
  const cards = exercises.map((exercise): ExerciseCard => {
    const mine = mainSets(today.filter((s) => sameName(s.exercise, exercise)));
    const planned = plannedSets(previousExerciseSession(sets, exercise, date), chosen[normalizeName(exercise)], mine.length);
    const spark = sparkline(sets, exercise);
    return {
      exercise,
      planned,
      done: mine.length,
      complete: mine.length > 0 && mine.length >= planned,
      spark,
      trend: sparkTrend(spark.values),
      prCount: mine.filter((s) => prIds.has(s.id)).length,
    };
  });
  const setsPlanned = cards.reduce((n, c) => n + c.planned, 0);
  const baselineDate = previousRoutineDate(sets, routineId, date);
  const stamps = today.map((s) => s.createdAt);
  // A set with drops is one set; its drops only add to the volume.
  const setsDone = mainSets(today).length;
  return {
    cards,
    summary: {
      setsDone,
      setsPlanned,
      progress: setsPlanned > 0 ? Math.min(1, setsDone / setsPlanned) : 0,
      volumeKg: volume(today),
      volumeChange: baselineDate ? volumeChange(today, sets.filter((s) => s.date === baselineDate)) : undefined,
      prCount: today.filter((s) => prIds.has(s.id)).length,
      ...(stamps.length ? { startedAt: Math.min(...stamps), lastSetAt: Math.max(...stamps) } : {}),
    },
  };
}

/** After this long without a new set the session counts as over and its clock stops. */
export const SESSION_IDLE_MS = 45 * 60 * 1000;

/**
 * How long today's session has run: from the first set to now while sets keep coming, frozen at
 * the latest set once the session has gone idle. Undefined before the first set.
 */
export function sessionDurationMs(startedAt: number | undefined, lastSetAt: number | undefined, now: number): number | undefined {
  if (startedAt === undefined || lastSetAt === undefined) return undefined;
  const end = now - lastSetAt >= SESSION_IDLE_MS ? lastSetAt : now;
  return Math.max(0, end - startedAt);
}

export interface SessionStats {
  sets: number;
  volumeKg: number;
  /** first to last set; undefined when the timestamps cannot tell (one set, imported data) */
  durationMs?: number;
  prCount: number;
}

/** Longer than this between first and last set is not one gym session: the timestamps are not real. */
const MAX_SESSION_MS = 6 * 60 * 60 * 1000;

export function sessionStats(session: SessionGroup, prIds: ReadonlySet<string>): SessionStats {
  const sets = session.exercises.flatMap((e) => e.sets);
  const stamps = sets.map((s) => s.createdAt);
  const span = stamps.length ? Math.max(...stamps) - Math.min(...stamps) : 0;
  return {
    sets: mainSets(sets).length,
    volumeKg: volume(sets),
    prCount: sets.filter((s) => prIds.has(s.id)).length,
    ...(span >= 60_000 && span <= MAX_SESSION_MS ? { durationMs: span } : {}),
  };
}

export interface StripDay {
  date: string;
  trained: boolean;
  today: boolean;
}

/** The last `days` days ending today, oldest first, marking the days with at least one set. */
export function weekStrip(sets: SetEntry[], today: string, days = 7): StripDay[] {
  const trained = new Set(live(sets).map((s) => s.date));
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i - (days - 1));
    return { date, trained: trained.has(date), today: date === today };
  });
}

export interface BestDelta {
  /** best value up to today */
  current: number;
  /** current minus the best value as it stood `days` ago; undefined when there was none back then */
  change?: number;
}

/**
 * The all-time best of a dated series and how much it grew over the last `days` days (28: four
 * weeks). Points without a value are skipped.
 */
export function bestWithDelta(points: { date: string; value: number | null }[], today: string, days = 28): BestDelta | undefined {
  const cutoff = addDays(today, -days);
  let current: number | undefined;
  let past: number | undefined;
  for (const p of points) {
    if (p.value === null || p.value <= 0) continue;
    if (current === undefined || p.value > current) current = p.value;
    if (p.date <= cutoff && (past === undefined || p.value > past)) past = p.value;
  }
  if (current === undefined) return undefined;
  return { current, ...(past !== undefined ? { change: current - past } : {}) };
}
