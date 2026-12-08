import { describe, expect, it } from 'vitest';
import {
  bestWithDelta,
  buildDashboard,
  classifyTrend,
  compareSets,
  plannedSets,
  previousExerciseSession,
  previousRoutineDate,
  sessionDurationMs,
  sessionStats,
  SESSION_IDLE_MS,
  sparkline,
  sparkTrend,
  volumeChange,
  weekStrip,
} from './dashboard';
import { addDays } from './dates';
import { groupSessions } from './stats';
import { makeSet } from './testUtils';

const MIN = 60_000;

describe('plannedSets', () => {
  it('copies the number of sets of the previous session, ignoring deleted ones', () => {
    expect(plannedSets([makeSet(), makeSet(), makeSet(), makeSet(), makeSet({ deleted: true })])).toBe(4);
  });
  it('falls back to 3 without a previous session', () => {
    expect(plannedSets(undefined)).toBe(3);
    expect(plannedSets([])).toBe(3);
  });
  it("takes today's choice over the previous session and over the default", () => {
    const four = [makeSet(), makeSet(), makeSet(), makeSet()];
    expect(plannedSets(four, 2)).toBe(2);
    expect(plannedSets(undefined, 5)).toBe(5);
    expect(plannedSets(four, undefined)).toBe(4);
  });
  it('rises with the sets done, so an extra set never reads 4/3', () => {
    expect(plannedSets(undefined, undefined, 4)).toBe(4);
    expect(plannedSets([makeSet(), makeSet()], 2, 3)).toBe(3);
    expect(plannedSets(undefined, 5, 3)).toBe(5);
  });
  it('counts a drop set of the previous session as one set', () => {
    expect(plannedSets([makeSet({ setNumber: 1 }), makeSet({ setNumber: 1, drop: 1 }), makeSet({ setNumber: 1, drop: 2 }), makeSet({ setNumber: 2 })])).toBe(2);
  });
});

describe('previousExerciseSession', () => {
  it('returns the sets of the latest earlier day, in set order', () => {
    const sets = [
      makeSet({ id: 'old', date: '2026-01-05' }),
      makeSet({ id: 'b', date: '2026-01-12', setNumber: 2 }),
      makeSet({ id: 'a', date: '2026-01-12', setNumber: 1 }),
      makeSet({ id: 'today', date: '2026-01-19' }),
      makeSet({ id: 'other', date: '2026-01-14', exercise: 'Remo T' }),
    ];
    expect(previousExerciseSession(sets, 'press plano', '2026-01-19').map((s) => s.id)).toEqual(['a', 'b']);
    expect(previousExerciseSession(sets, 'Press plano', '2026-01-05')).toEqual([]);
  });
});

describe('classifyTrend', () => {
  it('treats a change within 1% as flat', () => {
    expect(classifyTrend(100, 101)).toBe('flat');
    expect(classifyTrend(100, 99)).toBe('flat');
    expect(classifyTrend(100, 101.1)).toBe('up');
    expect(classifyTrend(100, 98.9)).toBe('down');
  });
  it('has no answer without a baseline', () => {
    expect(classifyTrend(0, 50)).toBeUndefined();
  });
});

describe('sparkline', () => {
  it('gives the estimated 1RM of the last 8 sessions, oldest first', () => {
    const sets = Array.from({ length: 10 }, (_, i) => makeSet({ date: addDays('2026-01-05', i * 7), weight: 100 + i, reps: 1 }));
    const s = sparkline(sets, 'Press plano');
    expect(s.metric).toBe('e1rm');
    expect(s.values).toEqual([102, 103, 104, 105, 106, 107, 108, 109]);
    expect(sparkTrend(s.values)).toBe('flat'); // 108 -> 109 is under 1%
  });
  it('uses reps for a bodyweight exercise', () => {
    const sets = [makeSet({ date: '2026-01-05', weight: 0, reps: 8 }), makeSet({ date: '2026-01-12', weight: 0, reps: 10 })];
    const s = sparkline(sets, 'Press plano');
    expect(s).toEqual({ metric: 'reps', values: [8, 10] });
    expect(sparkTrend(s.values)).toBe('up');
  });
  it('falls back to top weight when a session has no estimable 1RM', () => {
    const sets = [makeSet({ date: '2026-01-05', weight: 40, reps: 20 }), makeSet({ date: '2026-01-12', weight: 45, reps: 10 })];
    expect(sparkline(sets, 'Press plano')).toEqual({ metric: 'weight', values: [40, 45] });
  });
  it('has no trend with fewer than two sessions', () => {
    expect(sparkTrend([50])).toBeUndefined();
    expect(sparkTrend([])).toBeUndefined();
  });
});

describe('compareSets', () => {
  it('pairs sets by side and position and classifies each pair', () => {
    const previous = [makeSet({ id: 'p1', setNumber: 1, weight: 100, reps: 5 }), makeSet({ id: 'p2', setNumber: 2, weight: 100, reps: 5 }), makeSet({ id: 'p3', setNumber: 3 })];
    const today = [makeSet({ id: 't1', setNumber: 1, weight: 105, reps: 5 }), makeSet({ id: 't2', setNumber: 2, weight: 100, reps: 4 })];
    const rows = compareSets(today, previous);
    expect(rows.map((r) => [r.label, r.today?.id, r.previous?.id, r.trend])).toEqual([
      ['1', 't1', 'p1', 'up'],
      ['2', 't2', 'p2', 'down'],
      ['3', undefined, 'p3', undefined],
    ]);
  });
  it('keeps left and right apart', () => {
    const previous = [makeSet({ id: 'pl', side: 'left' }), makeSet({ id: 'pr', side: 'right' })];
    const today = [makeSet({ id: 'tr', side: 'right' })];
    const rows = compareSets(today, previous);
    expect(rows.map((r) => [r.label, r.today?.id, r.previous?.id])).toEqual([
      ['I1', undefined, 'pl'],
      ['D1', 'tr', 'pr'],
    ]);
  });
});

describe('volumeChange', () => {
  it('compares the sets done so far with the same number of sets last time', () => {
    const last = [1, 2, 3].map((n) => makeSet({ setNumber: n, weight: 100, reps: 10 }));
    const today = [makeSet({ setNumber: 1, weight: 110, reps: 10 })];
    expect(volumeChange(today, last)).toBeCloseTo(0.1, 5);
  });
  it('counts an extra set as more volume and ignores exercises without a counterpart', () => {
    const last = [makeSet({ weight: 100, reps: 10 })];
    const today = [makeSet({ setNumber: 1, weight: 100, reps: 10 }), makeSet({ setNumber: 2, weight: 100, reps: 10 }), makeSet({ exercise: 'Remo T', weight: 500, reps: 10 })];
    expect(volumeChange(today, last)).toBeCloseTo(1, 5);
  });
  it('compares set for set with the drops of each on both sides', () => {
    const before = [
      makeSet({ setNumber: 1, weight: 100, reps: 5 }),
      makeSet({ setNumber: 1, drop: 1, weight: 80, reps: 5 }),
      makeSet({ setNumber: 2, weight: 100, reps: 5 }),
    ];
    // One set today, without a drop: 500 against the first set back then with its drop (900).
    expect(volumeChange([makeSet({ setNumber: 1, weight: 100, reps: 5 })], before)).toBeCloseTo(500 / 900 - 1, 5);
    // One set with a drop today counts as that one set, not as two.
    const today = [makeSet({ setNumber: 1, weight: 100, reps: 5 }), makeSet({ setNumber: 1, drop: 1, weight: 80, reps: 5 })];
    expect(volumeChange(today, before)).toBeCloseTo(0, 5);
  });
  it('normalizes units and has no answer when nothing matches', () => {
    expect(volumeChange([makeSet({ weight: 220.462, unit: 'lb', reps: 10 })], [makeSet({ weight: 100, reps: 10 })])).toBeCloseTo(0, 3);
    expect(volumeChange([makeSet({ exercise: 'Remo T' })], [makeSet()])).toBeUndefined();
    expect(volumeChange([], [makeSet()])).toBeUndefined();
  });
});

describe('buildDashboard', () => {
  const date = '2026-01-19';
  const sets = [
    // last Monday: 4 sets of press, 2 of remo
    ...[1, 2, 3, 4].map((n) => makeSet({ date: '2026-01-12', setNumber: n, weight: 100, reps: 5, createdAt: n })),
    ...[1, 2].map((n) => makeSet({ date: '2026-01-12', exercise: 'Remo T', setNumber: n, weight: 50, reps: 10, createdAt: 10 + n })),
    // a different routine in between must not become the volume baseline
    makeSet({ date: '2026-01-14', dayKey: 'wed', routineId: 'squat', exercise: 'Prensa', weight: 200, reps: 10 }),
    // today
    makeSet({ id: 'pr', date, setNumber: 1, weight: 110, reps: 5, createdAt: 1000 }),
    makeSet({ id: 't2', date, setNumber: 2, weight: 100, reps: 5, createdAt: 1000 + 5 * MIN }),
    makeSet({ id: 'gone', date, setNumber: 3, weight: 300, reps: 5, createdAt: 2000, deleted: true }),
  ];
  const board = buildDashboard({ sets, exercises: ['Press plano', 'Remo T', 'Abs'], date, routineId: 'push', prIds: new Set(['pr']) });

  it('plans each exercise from its previous session, 3 for a new one', () => {
    expect(board.cards.map((c) => [c.exercise, c.planned, c.done, c.complete])).toEqual([
      ['Press plano', 4, 2, false],
      ['Remo T', 2, 0, false],
      ['Abs', 3, 0, false],
    ]);
  });
  it('sums sets, volume, records and the session bounds', () => {
    expect(board.summary).toMatchObject({ setsDone: 2, setsPlanned: 9, volumeKg: 1050, prCount: 1, startedAt: 1000, lastSetAt: 1000 + 5 * MIN });
    expect(board.summary.progress).toBeCloseTo(2 / 9, 5);
    expect(board.summary.volumeChange).toBeCloseTo(0.05, 5); // 1050 against the first two sets last Monday (1000)
  });
  it('gives each card its sparkline, trend and records', () => {
    expect(board.cards[0].spark.values).toHaveLength(2);
    expect(board.cards[0]).toMatchObject({ trend: 'up', prCount: 1 });
    expect(board.cards[2]).toMatchObject({ trend: undefined, prCount: 0, spark: { values: [] } });
  });
  it('raises the plan to an extra set, caps the ring at 100% and marks finished exercises', () => {
    const extra = [1, 2, 3].map((n) => makeSet({ date, exercise: 'Remo T', setNumber: n, createdAt: 5000 + n }));
    const b = buildDashboard({ sets: [...sets, ...extra], exercises: ['Remo T'], date, routineId: 'push', prIds: new Set() });
    expect(b.cards[0]).toMatchObject({ planned: 3, done: 3, complete: true }); // 2 last time, 3 done: 3/3, not 3/2
    expect(b.summary).toMatchObject({ setsDone: 5, setsPlanned: 3, progress: 1 });
  });
  it("follows the number of sets chosen today: fewer completes the exercise, and the total moves with it", () => {
    const chosen = { 'press plano': 2, 'remo t': 4, abs: 1 };
    const b = buildDashboard({ sets, exercises: ['Press plano', 'Remo T', 'Abs'], date, routineId: 'push', prIds: new Set(), chosen });
    expect(b.cards.map((c) => [c.planned, c.done, c.complete])).toEqual([
      [2, 2, true], // 4 last time, 2 today: done
      [4, 0, false],
      [1, 0, false],
    ]);
    expect(b.summary).toMatchObject({ setsDone: 2, setsPlanned: 7 });
    expect(b.summary.progress).toBeCloseTo(2 / 7, 5);
    // A choice below what is already done cannot hide a set.
    const low = buildDashboard({ sets, exercises: ['Press plano'], date, routineId: 'push', prIds: new Set(), chosen: { 'press plano': 1 } });
    expect(low.cards[0]).toMatchObject({ planned: 2, done: 2, complete: true });
  });
  it('counts a set with drops as one set and adds the drops to the volume only', () => {
    const drops = [
      makeSet({ id: 'dA', date, setNumber: 2, drop: 1, weight: 80, reps: 5, createdAt: 1000 + 6 * MIN }),
      makeSet({ id: 'dB', date, setNumber: 2, drop: 2, weight: 60, reps: 5, createdAt: 1000 + 7 * MIN }),
    ];
    const b = buildDashboard({ sets: [...sets, ...drops], exercises: ['Press plano', 'Remo T', 'Abs'], date, routineId: 'push', prIds: new Set(['pr', 'dA']) });
    expect(b.cards[0]).toMatchObject({ planned: 4, done: 2, complete: false });
    expect(b.summary).toMatchObject({ setsDone: 2, setsPlanned: 9, volumeKg: 1050 + 400 + 300, lastSetAt: 1000 + 7 * MIN });
    expect(b.cards[0].spark.values).toEqual(board.cards[0].spark.values); // the drops do not move the trend
  });
  it('is empty before the first set', () => {
    const b = buildDashboard({ sets: [], exercises: ['Abs'], date, routineId: 'push', prIds: new Set() });
    expect(b.summary).toEqual({ setsDone: 0, setsPlanned: 3, progress: 0, volumeKg: 0, volumeChange: undefined, prCount: 0 });
  });
});

describe('previousRoutineDate', () => {
  it('finds the latest earlier day of the same routine', () => {
    const sets = [makeSet({ date: '2026-01-05' }), makeSet({ date: '2026-01-12' }), makeSet({ date: '2026-01-13', dayKey: 'tue', routineId: 'pull' }), makeSet({ date: '2026-01-19' })];
    expect(previousRoutineDate(sets, 'push', '2026-01-19')).toBe('2026-01-12');
    expect(previousRoutineDate(sets, 'hamstring', '2026-01-19')).toBeUndefined();
  });
});

describe('a routine moved to another weekday', () => {
  // The split changed: Hamstring used to be done on Fridays and Push on Mondays; from 2026-01-19
  // on Hamstring is Monday's routine.
  const ham = (over: Parameters<typeof makeSet>[0]) => makeSet({ routineId: 'hamstring', exercise: 'Curl femoral', weight: 50, reps: 10, ...over });
  const sets = [
    makeSet({ date: '2026-01-12', dayKey: 'mon', routineId: 'push', weight: 100, reps: 5 }),
    ham({ date: '2026-01-09', dayKey: 'fri', setNumber: 1 }),
    ham({ date: '2026-01-16', dayKey: 'fri', setNumber: 1 }),
    ham({ date: '2026-01-16', dayKey: 'fri', setNumber: 2 }),
    ham({ date: '2026-01-19', dayKey: 'mon', setNumber: 1, weight: 55 }),
  ];

  it('compares Monday Hamstring with the Friday Hamstring session, not with last Monday (Push)', () => {
    expect(previousRoutineDate(sets, 'hamstring', '2026-01-19')).toBe('2026-01-16');
    const board = buildDashboard({ sets, exercises: ['Curl femoral'], date: '2026-01-19', routineId: 'hamstring', prIds: new Set() });
    expect(board.cards[0]).toMatchObject({ planned: 2, done: 1 }); // as many sets as last Friday
    expect(board.summary.volumeChange).toBeCloseTo(0.1, 5); // 55 x 10 against Friday's first set (50 x 10)
  });
  it('would have had no baseline when sessions were matched on the weekday', () => {
    // Monday before the change was Push: nothing of it may leak into Hamstring's comparison.
    expect(previousRoutineDate(sets, 'push', '2026-01-19')).toBe('2026-01-12');
    expect(groupSessions(sets).map((g) => [g.date, g.routineId])).toEqual([
      ['2026-01-19', 'hamstring'],
      ['2026-01-16', 'hamstring'],
      ['2026-01-12', 'push'],
      ['2026-01-09', 'hamstring'],
    ]);
  });
});

describe('sessionDurationMs', () => {
  it('is undefined before the first set', () => {
    expect(sessionDurationMs(undefined, undefined, 5000)).toBeUndefined();
  });
  it('runs from the first set to now while the session is active', () => {
    expect(sessionDurationMs(1000, 1000 + 10 * MIN, 1000 + 12 * MIN)).toBe(12 * MIN);
  });
  it('freezes at the latest set once idle, and never goes negative', () => {
    const last = 1000 + 50 * MIN;
    expect(sessionDurationMs(1000, last, last + SESSION_IDLE_MS)).toBe(50 * MIN);
    expect(sessionDurationMs(1000, 1000, 500)).toBe(0);
  });
});

describe('sessionStats', () => {
  it('totals sets, volume in kg, duration and records of one session', () => {
    const sets = [
      makeSet({ id: 'a', weight: 100, reps: 5, createdAt: 0 }),
      makeSet({ id: 'b', exercise: 'Remo T', weight: 100, unit: 'lb', reps: 10, createdAt: 40 * MIN }),
    ];
    const stats = sessionStats(groupSessions(sets)[0], new Set(['b']));
    expect(stats).toMatchObject({ sets: 2, prCount: 1, durationMs: 40 * MIN });
    expect(stats.volumeKg).toBeCloseTo(500 + 453.59, 1);
  });
  it('counts a drop set once and adds its drops to the volume', () => {
    const day = groupSessions([
      makeSet({ id: 'a', setNumber: 1, weight: 100, reps: 5, createdAt: 0 }),
      makeSet({ id: 'a1', setNumber: 1, drop: 1, weight: 80, reps: 5, createdAt: MIN }),
    ])[0];
    expect(sessionStats(day, new Set())).toMatchObject({ sets: 1, volumeKg: 900 });
  });
  it('leaves the duration out when the timestamps cannot be a session', () => {
    expect(sessionStats(groupSessions([makeSet({ createdAt: 5 })])[0], new Set()).durationMs).toBeUndefined();
    const imported = [makeSet({ createdAt: 0 }), makeSet({ createdAt: 9 * 60 * MIN })];
    expect(sessionStats(groupSessions(imported)[0], new Set()).durationMs).toBeUndefined();
  });
});

describe('weekStrip', () => {
  it('lists the last 7 days ending today and marks trained days', () => {
    const strip = weekStrip([makeSet({ date: '2026-02-27' }), makeSet({ date: '2026-03-02' }), makeSet({ date: '2026-03-01', deleted: true }), makeSet({ date: '2026-02-01' })], '2026-03-02');
    expect(strip.map((d) => d.date)).toEqual(['2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(strip.map((d) => d.trained)).toEqual([false, false, false, true, false, false, true]);
    expect(strip.filter((d) => d.today).map((d) => d.date)).toEqual(['2026-03-02']);
  });
});

describe('bestWithDelta', () => {
  const points = [
    { date: '2026-01-01', value: 100 },
    { date: '2026-01-20', value: 95 },
    { date: '2026-02-10', value: null },
    { date: '2026-02-20', value: 110 },
  ];
  it('compares the best today with the best as it stood four weeks ago', () => {
    expect(bestWithDelta(points, '2026-02-25')).toEqual({ current: 110, change: 10 });
  });
  it('is zero when the record is older than four weeks', () => {
    expect(bestWithDelta(points.slice(0, 2), '2026-03-30')).toEqual({ current: 100, change: 0 });
  });
  it('has no delta without data from back then, and no answer without values', () => {
    expect(bestWithDelta(points, '2026-01-10')).toEqual({ current: 110 });
    expect(bestWithDelta([{ date: '2026-01-01', value: null }], '2026-02-25')).toBeUndefined();
  });
});

describe('compareSets with drops', () => {
  it('pairs main segments only', () => {
    const today = [makeSet({ id: 't1', setNumber: 1, weight: 100, reps: 5 }), makeSet({ id: 't1d', setNumber: 1, drop: 1, weight: 80, reps: 5 })];
    const before = [makeSet({ id: 'p1', setNumber: 1, weight: 95, reps: 5 }), makeSet({ id: 'p2', setNumber: 2, weight: 95, reps: 5 })];
    expect(compareSets(today, before).map((r) => [r.label, r.today?.id, r.previous?.id, r.trend])).toEqual([
      ['1', 't1', 'p1', 'up'],
      ['2', undefined, 'p2', undefined],
    ]);
  });
});
