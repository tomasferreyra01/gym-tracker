import { describe, expect, it } from 'vitest';
import { addExercise, addToPlan, emptyPlan, moveExercise, removeExercise, removeFromPlan, resolveSessionExercises, swapInPlan } from './templates';
import { makeSet } from './testUtils';
import type { DayTemplate } from './types';

const t: DayTemplate = { dayKey: 'mon', title: 'PUSH', exercises: ['A', 'B', 'C'] };

describe('template editing', () => {
  it('adds, ignoring blanks and accent/case duplicates', () => {
    expect(addExercise(t, 'D').exercises).toEqual(['A', 'B', 'C', 'D']);
    expect(addExercise(t, ' a ').exercises).toEqual(['A', 'B', 'C']);
    expect(addExercise(t, '  ')).toBe(t);
  });
  it('removes', () => {
    expect(removeExercise(t, 'b').exercises).toEqual(['A', 'C']);
  });
  it('reorders and ignores out-of-range moves', () => {
    expect(moveExercise(t, 0, 2).exercises).toEqual(['B', 'C', 'A']);
    expect(moveExercise(t, 2, 0).exercises).toEqual(['C', 'A', 'B']);
    expect(moveExercise(t, 0, 9)).toBe(t);
  });
});

describe('session plan', () => {
  it('swap removes the original and adds the replacement', () => {
    const plan = swapInPlan(emptyPlan('2026-01-05'), 'B', 'X');
    expect(resolveSessionExercises(t, plan, [])).toEqual(['A', 'C', 'X']);
  });
  it('keeps a removed exercise visible if it already has sets', () => {
    const plan = removeFromPlan(emptyPlan('d'), 'B');
    expect(resolveSessionExercises(t, plan, [makeSet({ exercise: 'B' })])).toEqual(['A', 'B', 'C']);
  });
  it('shows exercises logged that day that are not in the template', () => {
    expect(resolveSessionExercises(t, emptyPlan('d'), [makeSet({ exercise: 'Z' })])).toEqual(['A', 'B', 'C', 'Z']);
  });
  it('adding back a removed exercise un-removes it; no duplicate extras', () => {
    let plan = removeFromPlan(emptyPlan('d'), 'B');
    plan = addToPlan(plan, 'b');
    expect(plan.removed).toEqual([]);
    plan = addToPlan(addToPlan(plan, 'N'), 'n');
    expect(plan.added).toEqual(['b', 'N']);
  });
});
