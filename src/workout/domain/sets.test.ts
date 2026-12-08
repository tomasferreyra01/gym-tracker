import { describe, expect, it } from 'vitest';
import { groupSets, isDrop, mainSets, nextSetLabel, setLabels } from './sets';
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
    expect([labels.get('l1'), labels.get('r1'), labels.get('l2')]).toEqual(['I1', 'D1', 'I2']);
    expect(nextSetLabel(sets, 'right')).toBe('D2');
    expect(nextSetLabel(sets, 'left')).toBe('I3');
  });
  it('tells apart two sets that share a stored number (older side edits)', () => {
    const sets = [makeSet({ id: 'a', side: 'left', setNumber: 1, createdAt: 1 }), makeSet({ id: 'b', side: 'left', setNumber: 1, createdAt: 2 })];
    expect([...setLabels(sets).values()]).toEqual(['I1', 'I2']);
  });
});

describe('drop sets', () => {
  // set 1 with two drops, set 2 plain; rows given out of order on purpose
  const sets = [
    makeSet({ id: 'd2', setNumber: 1, drop: 2, weight: 45, reps: 6, createdAt: 3 }),
    makeSet({ id: 's2', setNumber: 2, weight: 72.5, reps: 8, createdAt: 4 }),
    makeSet({ id: 's1', setNumber: 1, weight: 72.5, reps: 9, createdAt: 1 }),
    makeSet({ id: 'd1', setNumber: 1, drop: 1, weight: 57.5, reps: 6, createdAt: 2 }),
    makeSet({ id: 'gone', setNumber: 1, drop: 3, deleted: true, createdAt: 5 }),
  ];

  it('treats a missing or zero drop as a main segment', () => {
    expect([isDrop(makeSet()), isDrop(makeSet({ drop: 0 })), isDrop(makeSet({ drop: 1 }))]).toEqual([false, false, true]);
    expect(mainSets(sets).map((s) => s.id).sort()).toEqual(['s1', 's2']);
  });
  it('groups each set with its drops in order, leaving deleted segments out', () => {
    expect(groupSets(sets).map((g) => [g.main.id, g.drops.map((d) => d.id)])).toEqual([
      ['s1', ['d1', 'd2']],
      ['s2', []],
    ]);
  });
  it('labels and counts a set with drops as one set', () => {
    expect([...setLabels(sets)]).toEqual([['s1', '1'], ['s2', '2']]);
    expect(nextSetLabel(sets, 'both')).toBe('3');
  });
  it('keeps the drops of each side with their own set', () => {
    const uni = [
      makeSet({ id: 'l1', side: 'left', setNumber: 1, createdAt: 1 }),
      makeSet({ id: 'r1', side: 'right', setNumber: 1, createdAt: 2 }),
      makeSet({ id: 'rd', side: 'right', setNumber: 1, drop: 1, createdAt: 3 }),
    ];
    expect(groupSets(uni).map((g) => [g.main.id, g.drops.map((d) => d.id)])).toEqual([['l1', []], ['r1', ['rd']]]);
    expect(nextSetLabel(uni, 'right')).toBe('D2');
  });
  it('gives a drop to the set logged before it when two sets share a number', () => {
    const merged = [
      makeSet({ id: 'a', setNumber: 1, createdAt: 10 }),
      makeSet({ id: 'a-drop', setNumber: 1, drop: 1, createdAt: 11 }),
      makeSet({ id: 'b', setNumber: 1, createdAt: 20 }),
      makeSet({ id: 'b-drop', setNumber: 1, drop: 1, createdAt: 21 }),
    ];
    expect(groupSets(merged).map((g) => [g.main.id, g.drops.map((d) => d.id)])).toEqual([['a', ['a-drop']], ['b', ['b-drop']]]);
  });
  it('still shows a drop whose main segment is gone, without counting it as a set', () => {
    const orphan = [makeSet({ id: 'main', setNumber: 1, deleted: true }), makeSet({ id: 'left-over', setNumber: 1, drop: 1 })];
    expect(groupSets(orphan).map((g) => g.main.id)).toEqual(['left-over']);
    expect(mainSets(orphan)).toEqual([]);
  });
});
