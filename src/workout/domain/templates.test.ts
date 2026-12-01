import { describe, expect, it } from 'vitest';
import { addExercise, addToPlan, emptyPlan, planSetsInPlan, moveExercise, removeExercise, removeFromPlan, resolveSessionExercises, swapInPlan } from './templates';
import { makeSet } from './testUtils';
import type { Routine } from './types';

const t: Routine = { id: 'push', title: 'PUSH', exercises: ['A', 'B', 'C'] };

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
  const plan0 = emptyPlan('2026-01-05', 'push');
  it('swap puts the replacement where the original was', () => {
    const plan = swapInPlan(plan0, 'B', 'X');
    expect(resolveSessionExercises(t, plan, [])).toEqual(['A', 'X', 'C']); // used to be A, C, X
  });
  it('swapping the replacement again keeps the slot, and swapping back restores the template', () => {
    const twice = swapInPlan(swapInPlan(plan0, 'B', 'X'), 'x', 'Y');
    expect(resolveSessionExercises(t, twice, [])).toEqual(['A', 'Y', 'C']);
    const back = swapInPlan(swapInPlan(plan0, 'B', 'X'), 'X', 'b');
    expect(resolveSessionExercises(t, back, [])).toEqual(['A', 'B', 'C']);
    expect(back.swaps).toEqual([]);
  });
  it('swaps an extra exercise in place', () => {
    const plan = swapInPlan(addToPlan(addToPlan(plan0, 'N'), 'M'), 'N', 'Z');
    expect(resolveSessionExercises(t, plan, [])).toEqual(['A', 'B', 'C', 'Z', 'M']);
  });
  it('keeps a swapped-out exercise that already has sets, followed by its replacement', () => {
    const plan = swapInPlan(plan0, 'B', 'X');
    expect(resolveSessionExercises(t, plan, [makeSet({ exercise: 'B' })])).toEqual(['A', 'B', 'X', 'C']);
  });
  it('keeps a removed exercise visible if it already has sets', () => {
    const plan = removeFromPlan(plan0, 'B');
    expect(resolveSessionExercises(t, plan, [makeSet({ exercise: 'B' })])).toEqual(['A', 'B', 'C']);
  });
  it('shows exercises logged that day that are not in the template', () => {
    expect(resolveSessionExercises(t, plan0, [makeSet({ exercise: 'Z' })])).toEqual(['A', 'B', 'C', 'Z']);
  });
  it('adding back a removed exercise un-removes it; no duplicate extras', () => {
    let plan = removeFromPlan(plan0, 'B');
    plan = addToPlan(plan, 'b');
    expect(plan.removed).toEqual([]);
    plan = addToPlan(addToPlan(plan, 'N'), 'n');
    expect(plan.added).toEqual(['b', 'N']);
  });
});

describe("today's set count in the session plan", () => {
  it('is kept per exercise whatever the spelling, within 1 to 10, leaving the rest of the plan alone', () => {
    let plan = addToPlan(emptyPlan('2026-01-05', 'push'), 'Dips');
    plan = planSetsInPlan(plan, 'Jalón uni', 2);
    plan = planSetsInPlan(plan, 'jalon  UNI', 4);
    plan = planSetsInPlan(plan, 'Abs', 0);
    plan = planSetsInPlan(plan, 'Dips', 99);
    expect(plan.planned).toEqual({ 'jalon uni': 4, abs: 1, dips: 10 });
    expect(plan.added).toEqual(['Dips']);
  });
});
