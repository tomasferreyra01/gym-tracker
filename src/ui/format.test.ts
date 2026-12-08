import { describe, expect, it } from 'vitest';
import { fmtDuration, fmtNum, fmtPercent, fmtSet, fmtVolume, parseNum, relativeTime } from './format';

describe('format helpers', () => {
  it('formats numbers without float noise', () => {
    expect(fmtNum(80)).toBe('80');
    expect(fmtNum(82.5)).toBe('82.5');
    expect(fmtNum(0.1 + 0.2)).toBe('0.3');
  });
  it('formats sets with side prefix', () => {
    expect(fmtSet({ weight: 30, unit: 'lb', reps: 9, side: 'left' })).toBe('I 30lb × 9');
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

describe('dashboard formats', () => {
  it('shows volume in kg and switches to tonnes from 1000 kg', () => {
    expect(fmtVolume(0)).toEqual({ value: '0', unit: 'kg' });
    expect(fmtVolume(999.4)).toEqual({ value: '999', unit: 'kg' });
    expect(fmtVolume(1000)).toEqual({ value: '1.0', unit: 't' });
    expect(fmtVolume(4234)).toEqual({ value: '4.2', unit: 't' });
  });
  it('shows a percentage without its sign', () => {
    expect(fmtPercent(0.124)).toBe('12%');
    expect(fmtPercent(-0.5)).toBe('50%');
  });
  it('words a session length', () => {
    expect(fmtDuration(20_000)).toBe('1 min');
    expect(fmtDuration(48 * 60_000)).toBe('48 min');
    expect(fmtDuration(65 * 60_000)).toBe('1 h 5 min');
  });
});

describe('relativeTime', () => {
  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  const ago = (ms: number) => relativeTime(now - ms, now);
  it('says "recién" under a minute, and for timestamps slightly in the future', () => {
    expect(ago(0)).toBe('recién');
    expect(ago(59_000)).toBe('recién');
    expect(ago(-5_000)).toBe('recién');
  });
  it('counts minutes, then hours, then days', () => {
    expect(ago(60_000)).toBe('hace 1 minuto');
    expect(ago(2 * 60_000 + 10_000)).toBe('hace 2 minutos');
    expect(ago(59 * 60_000)).toBe('hace 59 minutos');
    expect(ago(60 * 60_000)).toBe('hace 1 hora');
    expect(ago(5 * 3_600_000)).toBe('hace 5 horas');
    expect(ago(24 * 3_600_000)).toBe('ayer');
    expect(ago(3 * 24 * 3_600_000)).toBe('hace 3 días');
  });
});
