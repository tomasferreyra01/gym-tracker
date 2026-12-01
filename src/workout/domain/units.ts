import type { Unit } from './types';

export const KG_PER_LB = 0.45359237;

export function lbToKg(lb: number): number {
  return lb * KG_PER_LB;
}

export function kgToLb(kg: number): number {
  return kg / KG_PER_LB;
}

export function toKg(weight: number, unit: Unit): number {
  return unit === 'kg' ? weight : lbToKg(weight);
}

export function convertWeight(weight: number, from: Unit, to: Unit): number {
  if (from === to) return weight;
  return from === 'kg' ? kgToLb(weight) : lbToKg(weight);
}

/** Round to a step (e.g. 2.5 kg / 5 lb plates), avoiding float noise. */
export function roundToStep(value: number, step: number): number {
  return Math.round(Math.round(value / step) * step * 1000) / 1000;
}

export function weightStep(unit: Unit): number {
  return unit === 'kg' ? 2.5 : 5;
}

/** Smallest increment worth showing for a load too light for a plate step. */
const FINE_STEP = 0.5;

/**
 * Weight converted for display in another unit, rounded to that unit's plate step. Loads lighter
 * than two steps are rounded to 0.5 instead, and never down to zero: 1 kg is 2 lb, not 0 lb.
 */
export function convertRounded(weight: number, from: Unit, to: Unit): number {
  if (from === to || weight <= 0) return weight;
  const exact = convertWeight(weight, from, to);
  const step = weightStep(to);
  if (exact >= 2 * step) return roundToStep(exact, step);
  return Math.max(FINE_STEP, roundToStep(exact, FINE_STEP));
}

/** How much of the weight stays on for the next segment of a drop set. */
export const DROP_FACTOR = 0.8;

/**
 * Weight suggested for a drop: about 20% less than the segment before it, rounded to the unit's
 * plate step. Light loads move in 0.5 steps; the result is lower than `weight` whenever something
 * lower exists and never reaches zero. Bodyweight (0) stays bodyweight.
 */
export function dropWeight(weight: number, unit: Unit): number {
  if (weight <= 0) return 0;
  const exact = weight * DROP_FACTOR;
  const step = weightStep(unit);
  const rounded = exact >= 2 * step ? roundToStep(exact, step) : Math.max(FINE_STEP, roundToStep(exact, FINE_STEP));
  return rounded < weight ? rounded : Math.max(FINE_STEP, roundToStep(weight - FINE_STEP, FINE_STEP));
}

/** Collapse case/accents/whitespace so "Jalón  uni" and "jalon uni" compare equal. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
