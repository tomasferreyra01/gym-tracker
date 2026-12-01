import { describe, expect, it } from 'vitest';
import { epley1RM, exerciseRecords, exerciseSeries, exercisesByUsage, groupSessions, prSetIds, setVolumeKg, weekStart, weeklyVolume } from './stats';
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

describe('prSetIds', () => {
  const ids = (sets: ReturnType<typeof makeSet>[]) => [...prSetIds(sets)].sort();
  it('marks the sets that beat every earlier set of the exercise, across units', () => {
    const sets = [
      makeSet({ id: 'first', weight: 100, reps: 5, date: '2026-01-05' }),
      makeSet({ id: 'equal', weight: 100, reps: 5, date: '2026-01-12' }),
      makeSet({ id: 'better', weight: 105, reps: 5, date: '2026-01-19' }),
      makeSet({ id: 'lb', weight: 250, unit: 'lb', reps: 5, date: '2026-01-26' }), // 113.4 kg
      makeSet({ id: 'other', exercise: 'Prensa', weight: 200, reps: 8, date: '2026-01-19' }),
      makeSet({ id: 'gone', weight: 300, reps: 5, date: '2026-01-27', deleted: true }),
    ];
    expect(ids(sets)).toEqual(['better', 'lb']);
  });
  it('never marks the first day of an exercise, even when its sets improve', () => {
    const sets = [makeSet({ id: 'a', weight: 60, reps: 8, createdAt: 1 }), makeSet({ id: 'b', weight: 70, reps: 8, createdAt: 2 })];
    expect(ids(sets)).toEqual([]);
  });
  it('marks each improvement within a later day, in the order the sets were logged', () => {
    const sets = [
      makeSet({ id: 'old', weight: 60, reps: 8, date: '2026-01-05' }),
      makeSet({ id: 'a', weight: 62.5, reps: 8, date: '2026-01-12', createdAt: 10 }),
      makeSet({ id: 'b', weight: 62.5, reps: 8, date: '2026-01-12', createdAt: 11 }),
      makeSet({ id: 'c', weight: 65, reps: 8, date: '2026-01-12', createdAt: 12 }),
    ];
    expect(ids(sets)).toEqual(['a', 'c']);
  });
  it('compares bodyweight sets by reps and ignores sets too long to estimate a 1RM', () => {
    const sets = [
      makeSet({ id: 'bw1', weight: 0, reps: 8, date: '2026-01-05' }),
      makeSet({ id: 'bw2', weight: 0, reps: 10, date: '2026-01-12' }),
      makeSet({ id: 'w1', weight: 10, reps: 5, date: '2026-01-12' }), // first weighted set: nothing to beat
      makeSet({ id: 'w2', weight: 10, reps: 30, date: '2026-01-19' }), // 30 reps: no estimate
      makeSet({ id: 'w3', weight: 12.5, reps: 5, date: '2026-01-19' }),
    ];
    expect(ids(sets)).toEqual(['bw2', 'w3']);
  });
});

describe('drop sets in stats', () => {
  // Week 1: 60 x 8. Week 2: 62.5 x 8 followed by two drops; the first drop alone would beat week 1
  // on reps (55 x 20) and the second is logged heavier than the main segment by mistake.
  const sets = [
    makeSet({ id: 'w1', date: '2026-01-05', weight: 60, reps: 8, createdAt: 1 }),
    makeSet({ id: 'main', date: '2026-01-12', setNumber: 1, weight: 62.5, reps: 8, createdAt: 10 }),
    makeSet({ id: 'drop1', date: '2026-01-12', setNumber: 1, drop: 1, weight: 55, reps: 20, createdAt: 11 }),
    makeSet({ id: 'drop2', date: '2026-01-12', setNumber: 1, drop: 2, weight: 90, reps: 5, createdAt: 12 }),
  ];

  it('adds every segment to the volume', () => {
    expect(weeklyVolume(sets)).toEqual([
      { weekStart: '2026-01-05', volumeKg: 480 },
      { weekStart: '2026-01-12', volumeKg: 62.5 * 8 + 55 * 20 + 90 * 5 },
    ]);
  });
  it('never makes a drop a personal record, nor lets it raise the bar for later sets', () => {
    expect([...prSetIds(sets)]).toEqual(['main']);
    // 80 x 5 beats the main segment (62.5 x 8) but not the drop logged at 90 x 5: still a record.
    const later = makeSet({ id: 'later', date: '2026-01-19', weight: 80, reps: 5, createdAt: 20 });
    expect(prSetIds([...sets, later]).has('later')).toBe(true);
  });
  it('charts and records only the main segments', () => {
    expect(exerciseSeries(sets, 'Press plano')[1]).toMatchObject({ topWeightKg: 62.5, topReps: 8 });
    expect(exerciseSeries(sets, 'Press plano')[1].e1rmKg).toBeCloseTo(62.5 * (1 + 8 / 30), 5);
    const records = exerciseRecords(sets, 'Press plano');
    expect(records.heaviest).toMatchObject({ id: 'main', weightKg: 62.5, reps: 8 });
    expect(records.bestE1rm).toMatchObject({ id: 'main' });
    expect(records.mostReps).toMatchObject({ reps: 8 });
    expect(records.repsAtWeight.map((r) => r.weight)).toEqual([62.5, 60]);
  });
  it('keeps the drops in the History session and counts usage by sets', () => {
    expect(groupSessions(sets)[0].exercises[0].sets.map((s) => s.id)).toEqual(['main', 'drop1', 'drop2']);
    const other = [1, 2, 3].map((n) => makeSet({ exercise: 'Remo T', setNumber: n }));
    expect(exercisesByUsage([...sets, ...other])).toEqual(['Remo T', 'Press plano']); // 3 sets against 2, not against 4 rows
  });
});
