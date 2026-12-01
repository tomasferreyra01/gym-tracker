import { describe, expect, it } from 'vitest';
import { DEFAULT_REST_SECONDS, fmtClock, normalizeRestTarget, REST_STALE_MS, restState } from './restTimer';

describe('restState', () => {
  it('measures elapsed time from the start timestamp', () => {
    expect(restState(10_000, 90, 55_000)).toEqual({ elapsedMs: 45_000, progress: 0.5, reached: false, stale: false });
  });
  it('reaches the target and caps the progress', () => {
    expect(restState(0, 90, 90_000)).toMatchObject({ reached: true, progress: 1 });
    expect(restState(0, 90, 200_000)).toMatchObject({ reached: true, progress: 1, elapsedMs: 200_000 });
  });
  it('reads a clock that went backwards as zero', () => {
    expect(restState(10_000, 90, 5_000)).toMatchObject({ elapsedMs: 0, progress: 0, reached: false });
  });
  it('goes stale after half an hour', () => {
    expect(restState(0, 90, REST_STALE_MS - 1).stale).toBe(false);
    expect(restState(0, 90, REST_STALE_MS).stale).toBe(true);
  });
});

describe('normalizeRestTarget', () => {
  it('accepts only the presets', () => {
    expect(normalizeRestTarget(120)).toBe(120);
    expect(normalizeRestTarget(45)).toBe(DEFAULT_REST_SECONDS);
    expect(normalizeRestTarget('120')).toBe(DEFAULT_REST_SECONDS);
    expect(normalizeRestTarget(null)).toBe(DEFAULT_REST_SECONDS);
  });
});

describe('fmtClock', () => {
  it('formats mm:ss and h:mm:ss', () => {
    expect(fmtClock(0)).toBe('0:00');
    expect(fmtClock(65_999)).toBe('1:05');
    expect(fmtClock(3_725_000)).toBe('1:02:05');
    expect(fmtClock(-5)).toBe('0:00');
  });
});
