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

/** Collapse case/accents/whitespace so "Jalón  uni" and "jalon uni" compare equal. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
