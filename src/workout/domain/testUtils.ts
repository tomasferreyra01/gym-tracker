import type { SetEntry } from './types';

let n = 0;
export function makeSet(over: Partial<SetEntry> = {}): SetEntry {
  n += 1;
  return {
    id: `id-${n}`,
    date: '2026-01-05',
    dayKey: 'mon',
    routineId: 'push',
    exercise: 'Press plano',
    setNumber: 1,
    side: 'both',
    weight: 100,
    unit: 'kg',
    reps: 5,
    createdAt: n,
    updatedAt: n,
    ...over,
  };
}
