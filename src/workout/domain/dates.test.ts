import { describe, expect, it } from 'vitest';
import { addDays, dayKeyFor, dayKeyOf, fromLocalDate, msUntilNextLocalDay, toLocalDate } from './dates';

describe('local dates', () => {
  it('round-trips a local date and maps it to a day key', () => {
    const monday = fromLocalDate('2026-01-05');
    expect(toLocalDate(monday)).toBe('2026-01-05');
    expect(dayKeyFor(monday)).toBe('mon');
    // Regression: weekends used to be reported as Monday (the weekday doubled as the routine).
    expect(dayKeyOf('2026-01-10')).toBe('sat');
    expect(dayKeyOf('2026-01-11')).toBe('sun');
    expect(dayKeyOf('2026-01-09')).toBe('fri');
  });
  it('knows how long until the local date changes', () => {
    expect(msUntilNextLocalDay(new Date(2026, 0, 5, 23, 59, 30))).toBe(30_000);
    expect(msUntilNextLocalDay(new Date(2026, 0, 5, 0, 0, 0))).toBe(24 * 3_600_000);
    const late = new Date(2026, 11, 31, 23, 59, 59, 999);
    expect(toLocalDate(new Date(late.getTime() + msUntilNextLocalDay(late)))).toBe('2027-01-01');
  });
});

describe('addDays', () => {
  it('moves across month and year boundaries in both directions', () => {
    expect(addDays('2026-02-27', 3)).toBe('2026-03-02');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2026-06-15', 0)).toBe('2026-06-15');
  });
});
