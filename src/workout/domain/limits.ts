/** What the app lets the user enter. The Apps Script accepts wider ranges on purpose (older data). */
export const MAX_WEIGHT = 1000;
export const MIN_REPS = 1;
export const MAX_REPS = 100;

/** Weight in the set's own unit: 0 (bodyweight) to MAX_WEIGHT, without float noise. */
export function clampWeight(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_WEIGHT, Math.max(0, Math.round(value * 1000) / 1000));
}

/** Reps are whole numbers from 1 to MAX_REPS. */
export function clampReps(value: number): number {
  if (!Number.isFinite(value)) return MIN_REPS;
  return Math.min(MAX_REPS, Math.max(MIN_REPS, Math.round(value)));
}
