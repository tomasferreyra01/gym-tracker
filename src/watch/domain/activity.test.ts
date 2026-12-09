import { describe, expect, it } from 'vitest';
import { strengthOnDay, toWatchActivity } from './activity';

// Synthetic entry shaped like a Garmin list entry (invented ids and values, no owner fields).
const entry = (over: Record<string, unknown> = {}) => ({
  activityId: 1001,
  activityName: 'Fuerza',
  typeKey: 'strength_training',
  startTimeLocal: '2026-12-01 18:30:00',
  duration: 5940.5,
  calories: 558.2,
  averageHR: 112.4,
  maxHR: 158,
  ...over,
});

describe('toWatchActivity', () => {
  it('maps the whitelisted fields', () => {
    expect(toWatchActivity(entry())).toEqual({
      id: '1001',
      name: 'Fuerza',
      start: '2026-12-01 18:30:00',
      durationSec: 5940.5,
      calories: 558.2,
      avgHr: 112.4,
      maxHr: 158,
      typeKey: 'strength_training',
    });
  });

  it('turns missing, null or non-finite numbers into undefined', () => {
    const a = toWatchActivity(entry({ calories: null, averageHR: NaN, maxHR: Infinity }))!;
    expect(a.calories).toBeUndefined();
    expect(a.avgHr).toBeUndefined();
    expect(a.maxHr).toBeUndefined();
    expect(toWatchActivity(entry({ calories: undefined }))!.calories).toBeUndefined();
  });

  it.each([
    ['no id', { activityId: undefined }],
    ['no start', { startTimeLocal: undefined }],
    ['malformed start', { startTimeLocal: 'yesterday' }],
    ['no duration', { duration: null }],
    ['non-finite duration', { duration: NaN }],
  ])('drops an entry with %s', (_, over) => {
    expect(toWatchActivity(entry(over))).toBeUndefined();
  });

  it('drops non-objects', () => {
    expect(toWatchActivity(null)).toBeUndefined();
    expect(toWatchActivity('x')).toBeUndefined();
  });
});

describe('strengthOnDay', () => {
  it('keeps strength entries of the day, earliest first, without the type key', () => {
    const list = [
      entry({ activityId: 1002, startTimeLocal: '2026-12-01 20:00:00' }),
      entry({ activityId: 1003, typeKey: 'running' }),
      entry({ activityId: 1004, startTimeLocal: '2026-12-02 08:00:00' }),
      entry({ activityId: 1005, startTimeLocal: '2026-12-01 07:00:00' }),
      entry({ activityId: undefined }),
    ];
    const result = strengthOnDay(list, '2026-12-01');
    expect(result.map((a) => a.id)).toEqual(['1005', '1002']);
    expect(result[0]).not.toHaveProperty('typeKey');
  });

  it('is empty when nothing matches', () => {
    expect(strengthOnDay([entry()], '2026-12-03')).toEqual([]);
    expect(strengthOnDay([], '2026-12-01')).toEqual([]);
  });
});
