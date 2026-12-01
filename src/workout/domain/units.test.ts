import { describe, expect, it } from 'vitest';
import { dropWeight, convertRounded, convertWeight, kgToLb, lbToKg, normalizeName, roundToStep, toKg, weightStep } from './units';

describe('units', () => {
  it('converts lb to kg with the exact factor', () => {
    expect(lbToKg(100)).toBeCloseTo(45.359237, 6);
  });
  it('round-trips kg and lb', () => {
    expect(kgToLb(lbToKg(135))).toBeCloseTo(135, 9);
  });
  it('toKg is identity for kg', () => {
    expect(toKg(80, 'kg')).toBe(80);
    expect(toKg(200, 'lb')).toBeCloseTo(90.718474, 5);
  });
  it('convertWeight handles same and cross units', () => {
    expect(convertWeight(50, 'kg', 'kg')).toBe(50);
    expect(convertWeight(100, 'lb', 'kg')).toBeCloseTo(45.359237, 6);
    expect(convertWeight(45.359237, 'kg', 'lb')).toBeCloseTo(100, 6);
  });
  it('roundToStep snaps to plate increments', () => {
    expect(roundToStep(41.3, 2.5)).toBe(42.5);
    expect(roundToStep(101, 5)).toBe(100);
  });
  it('weightStep is 2.5 kg / 5 lb', () => {
    expect(weightStep('kg')).toBe(2.5);
    expect(weightStep('lb')).toBe(5);
  });
  it('convertRounded keeps light loads instead of collapsing them to zero', () => {
    expect(convertRounded(1, 'kg', 'lb')).toBe(2); // was 0 with the 5 lb step
    expect(convertRounded(5, 'lb', 'kg')).toBe(2.5);
    expect(convertRounded(0.1, 'kg', 'lb')).toBe(0.5);
    expect(convertRounded(80, 'kg', 'lb')).toBe(175);
    expect(convertRounded(180, 'lb', 'kg')).toBe(82.5);
    expect(convertRounded(0, 'kg', 'lb')).toBe(0);
    expect(convertRounded(42, 'kg', 'kg')).toBe(42);
  });
  it('normalizeName ignores case, accents and spacing', () => {
    expect(normalizeName('  Jalón   UNI ')).toBe('jalon uni');
    expect(normalizeName('Jalon uni')).toBe('jalon uni');
  });
});

describe('dropWeight', () => {
  it('takes about 20% off and rounds to the plate step of the unit', () => {
    expect(dropWeight(72.5, 'kg')).toBe(57.5);
    expect(dropWeight(57.5, 'kg')).toBe(45);
    expect(dropWeight(100, 'kg')).toBe(80);
    expect(dropWeight(135, 'lb')).toBe(110);
    expect(dropWeight(10, 'kg')).toBe(7.5);
  });
  it('moves light loads in 0.5 steps, always down when it can, and never to zero', () => {
    expect(dropWeight(5, 'kg')).toBe(4);
    expect(dropWeight(2.5, 'kg')).toBe(2);
    expect(dropWeight(1, 'kg')).toBe(0.5);
    expect(dropWeight(0.5, 'kg')).toBe(0.5);
    expect(dropWeight(5, 'lb')).toBe(4);
  });
  it('leaves bodyweight alone', () => {
    expect(dropWeight(0, 'kg')).toBe(0);
  });
});
