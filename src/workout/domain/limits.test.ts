import { describe, expect, it } from 'vitest';
import { clampReps, clampWeight } from './limits';

describe('input limits', () => {
  it('keeps reps a whole number between 1 and 100', () => {
    expect(clampReps(0)).toBe(1);
    expect(clampReps(-3)).toBe(1);
    expect(clampReps(7.6)).toBe(8);
    expect(clampReps(1e9)).toBe(100);
    expect(clampReps(Number.NaN)).toBe(1);
  });
  it('keeps weight between 0 and 1000 without float noise', () => {
    expect(clampWeight(-5)).toBe(0);
    expect(clampWeight(0)).toBe(0);
    expect(clampWeight(0.1 + 0.2)).toBe(0.3);
    expect(clampWeight(1e9)).toBe(1000);
    expect(clampWeight(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
