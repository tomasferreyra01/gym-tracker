import { describe, expect, it } from 'vitest';
import { nextSetLabel, setLabels } from './sets';
import { makeSet } from './testUtils';

describe('set labels', () => {
  it('numbers sets by position, hiding the gap a deleted set leaves', () => {
    const sets = [makeSet({ id: 'a', setNumber: 1 }), makeSet({ id: 'b', setNumber: 2, deleted: true }), makeSet({ id: 'c', setNumber: 3 })];
    expect([...setLabels(sets)]).toEqual([['a', '1'], ['c', '2']]);
    expect(nextSetLabel(sets, 'both')).toBe('3');
  });
  it('counts each side on its own', () => {
    const sets = [
      makeSet({ id: 'l1', side: 'left', setNumber: 1 }),
      makeSet({ id: 'r1', side: 'right', setNumber: 1 }),
      makeSet({ id: 'l2', side: 'left', setNumber: 2 }),
    ];
    const labels = setLabels(sets);
    expect([labels.get('l1'), labels.get('r1'), labels.get('l2')]).toEqual(['L1', 'R1', 'L2']);
    expect(nextSetLabel(sets, 'right')).toBe('R2');
    expect(nextSetLabel(sets, 'left')).toBe('L3');
  });
  it('tells apart two sets that share a stored number (older side edits)', () => {
    const sets = [makeSet({ id: 'a', side: 'left', setNumber: 1, createdAt: 1 }), makeSet({ id: 'b', side: 'left', setNumber: 1, createdAt: 2 })];
    expect([...setLabels(sets).values()]).toEqual(['L1', 'L2']);
  });
});
