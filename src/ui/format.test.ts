import { describe, expect, it } from 'vitest';
import { fmtNum, fmtSet, parseNum } from './format';

describe('format helpers', () => {
  it('formats numbers without float noise', () => {
    expect(fmtNum(80)).toBe('80');
    expect(fmtNum(82.5)).toBe('82.5');
    expect(fmtNum(0.1 + 0.2)).toBe('0.3');
  });
  it('formats sets with side prefix', () => {
    expect(fmtSet({ weight: 30, unit: 'lb', reps: 9, side: 'left' })).toBe('L 30lb × 9');
    expect(fmtSet({ weight: 80, unit: 'kg', reps: 8, side: 'both' })).toBe('80kg × 8');
  });
  it('parses typed numbers incl. comma decimals', () => {
    expect(parseNum('42,5')).toBe(42.5);
    expect(parseNum(' 7 ')).toBe(7);
    expect(parseNum('')).toBeUndefined();
    expect(parseNum('abc')).toBeUndefined();
    expect(parseNum('.5')).toBe(0.5);
    expect(parseNum('80.')).toBe(80);
  });
  it('refuses exponents, hex, signs and words that Number() would accept', () => {
    for (const text of ['1e9', '0x10', 'Infinity', '-5', '+5', '1,000.5', '0b11']) expect(parseNum(text)).toBeUndefined();
  });
});
