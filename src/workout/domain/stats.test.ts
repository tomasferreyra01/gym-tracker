import { describe, expect, it } from 'vitest';
import { detectPRs, epley1RM, isPR, setVolumeKg, topSetPerExercisePerDate, weekStart, weeklyVolume } from './stats';
import { makeSet } from './testUtils';

describe('epley1RM', () => {
  it('returns weight for a single and 0 for invalid input', () => {
    expect(epley1RM(100, 1)).toBe(100);
    expect(epley1RM(100, 0)).toBe(0);
    expect(epley1RM(0, 5)).toBe(0);
  });
  it('applies w * (1 + reps/30)', () => {
    expect(epley1RM(100, 5)).toBeCloseTo(116.6667, 3);
  });
});

describe('setVolumeKg', () => {
  it('normalizes lb to kg', () => {
    expect(setVolumeKg({ weight: 100, unit: 'lb', reps: 10 })).toBeCloseTo(453.59237, 4);
    expect(setVolumeKg({ weight: 50, unit: 'kg', reps: 10 })).toBe(500);
  });
});

describe('topSetPerExercisePerDate', () => {
  it('picks the best e1RM per exercise per date and normalizes to kg', () => {
    const sets = [
      makeSet({ weight: 100, reps: 5 }),
      makeSet({ weight: 110, reps: 3, setNumber: 2 }),
      makeSet({ exercise: 'press plano', weight: 225, unit: 'lb', reps: 5, date: '2026-01-12' }),
    ];
    const top = topSetPerExercisePerDate(sets);
    expect(top).toHaveLength(2);
    expect(top[0].date).toBe('2026-01-05');
    expect(top[0].weightKg).toBe(110); // 110x3 (121 e1RM) beats 100x5 (116.7)
  });
  it('compares by e1RM, not raw weight', () => {
    const top = topSetPerExercisePerDate([
      makeSet({ weight: 100, reps: 10 }), // 133.3
      makeSet({ weight: 110, reps: 3, setNumber: 2 }), // 121
    ]);
    expect(top[0].weightKg).toBe(100);
  });
  it('ignores deleted sets and merges name variants', () => {
    const top = topSetPerExercisePerDate([
      makeSet({ exercise: 'Jalón uni', weight: 50 }),
      makeSet({ exercise: 'jalon uni', weight: 60, deleted: true }),
    ]);
    expect(top).toHaveLength(1);
    expect(top[0].weightKg).toBe(50);
  });
});

describe('weekStart / weeklyVolume', () => {
  it('finds the Monday of the week', () => {
    expect(weekStart('2026-01-05')).toBe('2026-01-05'); // Monday
    expect(weekStart('2026-01-09')).toBe('2026-01-05'); // Friday
    expect(weekStart('2026-01-11')).toBe('2026-01-05'); // Sunday
  });
  it('sums kg x reps per week, ascending, skipping deleted', () => {
    const vol = weeklyVolume([
      makeSet({ weight: 100, reps: 5, date: '2026-01-05' }),
      makeSet({ weight: 100, reps: 5, date: '2026-01-07' }),
      makeSet({ weight: 50, reps: 10, date: '2026-01-12' }),
      makeSet({ weight: 999, reps: 10, date: '2026-01-12', deleted: true }),
    ]);
    expect(vol).toEqual([
      { weekStart: '2026-01-05', volumeKg: 1000 },
      { weekStart: '2026-01-12', volumeKg: 500 },
    ]);
  });
  it('can filter by exercise', () => {
    const vol = weeklyVolume(
      [makeSet({ exercise: 'A', weight: 10, reps: 10 }), makeSet({ exercise: 'B', weight: 20, reps: 10 })],
      'a',
    );
    expect(vol[0].volumeKg).toBe(100);
  });
});

describe('PR detection', () => {
  const history = [
    makeSet({ weight: 100, reps: 5, date: '2026-01-05' }),
    makeSet({ weight: 100, reps: 5, date: '2026-01-12' }), // equal: not a PR
    makeSet({ weight: 105, reps: 5, date: '2026-01-19' }), // PR
    makeSet({ exercise: 'Prensa', weight: 200, reps: 8, date: '2026-01-19' }),
  ];
  it('lists strictly improving e1RM sets chronologically per exercise', () => {
    const prs = detectPRs(history);
    expect(prs.map((p) => `${p.exercise}@${p.date}`)).toEqual([
      'Press plano@2026-01-05',
      'Press plano@2026-01-19',
      'Prensa@2026-01-19',
    ]);
  });
  it('isPR compares a candidate against history across units', () => {
    expect(isPR({ exercise: 'Press plano', weight: 250, unit: 'lb', reps: 5 }, history)).toBe(true); // 113.4kg
    expect(isPR({ exercise: 'Press plano', weight: 200, unit: 'lb', reps: 5 }, history)).toBe(false);
    expect(isPR({ exercise: 'New', weight: 10, unit: 'kg', reps: 5 }, history)).toBe(true);
  });
});
