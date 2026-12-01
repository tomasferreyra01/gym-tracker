import { describe, expect, it } from 'vitest';
import { exerciseRecords, exerciseSeries, exercisesByUsage, groupSessions } from './stats';
import { makeSet } from './testUtils';

describe('exerciseSeries', () => {
  it('gives top weight and best e1RM per session in kg, ascending, matching names loosely', () => {
    const sets = [
      makeSet({ date: '2026-01-12', weight: 100, reps: 5 }),
      makeSet({ date: '2026-01-05', weight: 90, reps: 8 }),
      makeSet({ date: '2026-01-05', weight: 100, reps: 1 }),
      makeSet({ date: '2026-01-05', exercise: 'Remo T' }),
      makeSet({ date: '2026-01-19', exercise: 'press  PLANO', weight: 220, unit: 'lb', reps: 3 }),
      makeSet({ date: '2026-01-19', weight: 500, deleted: true }),
    ];
    const s = exerciseSeries(sets, 'Press plano');
    expect(s.map((x) => x.date)).toEqual(['2026-01-05', '2026-01-12', '2026-01-19']);
    expect(s[0].topWeightKg).toBe(100);
    expect(s[0].e1rmKg).toBeCloseTo(90 * (1 + 8 / 30), 5);
    expect(s[2].topWeightKg).toBeCloseTo(99.79, 1);
  });
  it('is empty for unknown exercises', () => {
    expect(exerciseSeries([makeSet()], 'Nada')).toEqual([]);
  });
});

describe('exerciseRecords', () => {
  it('finds best e1RM, heaviest and best reps per weight', () => {
    const sets = [
      makeSet({ weight: 100, reps: 5, date: '2026-01-05' }),
      makeSet({ weight: 80, reps: 12, date: '2026-01-06' }),
      makeSet({ weight: 105, reps: 1, date: '2026-01-07' }),
      makeSet({ weight: 100, reps: 7, date: '2026-01-08' }),
      makeSet({ weight: 300, reps: 1, deleted: true }),
      makeSet({ weight: 0, reps: 10 }),
    ];
    const r = exerciseRecords(sets, 'Press plano');
    expect(r.bestE1rm?.date).toBe('2026-01-08');
    expect(r.heaviest?.weightKg).toBe(105);
    expect(r.repsAtWeight).toEqual([
      { weightKg: 105, reps: 1, date: '2026-01-07' },
      { weightKg: 100, reps: 7, date: '2026-01-08' },
      { weightKg: 80, reps: 12, date: '2026-01-06' },
    ]);
  });
  it('returns empty records when nothing is logged', () => {
    expect(exerciseRecords([], 'X')).toEqual({ bestE1rm: undefined, heaviest: undefined, repsAtWeight: [] });
  });
});

describe('exercisesByUsage', () => {
  it('orders by set count, merging spelling variants and ignoring deleted sets', () => {
    const sets = [
      makeSet({ exercise: 'Remo T' }),
      makeSet({ exercise: 'Jalón uni' }),
      makeSet({ exercise: 'jalon  uni' }),
      makeSet({ exercise: 'Remo T', deleted: true }),
      makeSet({ exercise: 'Remo T', deleted: true }),
    ];
    expect(exercisesByUsage(sets)).toEqual(['Jalón uni', 'Remo T']);
  });
});

describe('groupSessions', () => {
  it('groups newest date first, exercises in logging order, sets by number', () => {
    const sets = [
      makeSet({ date: '2026-01-05', exercise: 'A', setNumber: 2, createdAt: 2 }),
      makeSet({ date: '2026-01-05', exercise: 'B', setNumber: 1, createdAt: 3 }),
      makeSet({ date: '2026-01-05', exercise: 'A', setNumber: 1, createdAt: 4 }),
      makeSet({ date: '2026-01-12', exercise: 'C', dayKey: 'tue', createdAt: 5 }),
      makeSet({ date: '2026-01-12', exercise: 'C', deleted: true, createdAt: 6 }),
    ];
    const g = groupSessions(sets);
    expect(g.map((x) => x.date)).toEqual(['2026-01-12', '2026-01-05']);
    expect(g[0].dayKey).toBe('tue');
    expect(g[0].exercises[0].sets).toHaveLength(1);
    expect(g[1].exercises.map((e) => e.exercise)).toEqual(['A', 'B']);
    expect(g[1].exercises[0].sets.map((s) => s.setNumber)).toEqual([1, 2]);
  });
});
