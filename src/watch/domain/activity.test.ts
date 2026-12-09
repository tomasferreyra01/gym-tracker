import { describe, expect, it } from 'vitest';
import { strengthByDay, toWatchActivity } from './activity';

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

describe('strengthByDay', () => {
  it('groups strength entries by local day, earliest first, without the type key', () => {
    const list = [
      entry({ activityId: 1002, startTimeLocal: '2026-12-01 20:00:00' }),
      entry({ activityId: 1003, typeKey: 'running' }),
      entry({ activityId: 1004, startTimeLocal: '2026-12-02 08:00:00' }),
      entry({ activityId: 1005, startTimeLocal: '2026-12-01 07:00:00' }),
      entry({ activityId: undefined }),
    ];
    const byDay = strengthByDay(list, '2026-12-01', '2026-12-02');
    expect(Object.keys(byDay).sort()).toEqual(['2026-12-01', '2026-12-02']);
    expect(byDay['2026-12-01'].map((a) => a.id)).toEqual(['1005', '1002']);
    expect(byDay['2026-12-02'].map((a) => a.id)).toEqual(['1004']);
    expect(byDay['2026-12-01'][0]).not.toHaveProperty('typeKey');
  });

  it('assigns a late-evening activity to its local day and drops entries outside the range', () => {
    const list = [
      entry({ activityId: 1010, startTimeLocal: '2026-12-01 23:50:00' }),
      entry({ activityId: 1011, startTimeLocal: '2026-12-02 00:10:00' }),
      entry({ activityId: 1012, startTimeLocal: '2026-11-30 23:59:59' }),
      entry({ activityId: 1013, startTimeLocal: '2026-12-03 00:00:00' }),
    ];
    const byDay = strengthByDay(list, '2026-12-01', '2026-12-02');
    expect(byDay['2026-12-01'].map((a) => a.id)).toEqual(['1010']);
    expect(byDay['2026-12-02'].map((a) => a.id)).toEqual(['1011']);
    expect(Object.keys(byDay)).toHaveLength(2);
  });

  it('is empty when nothing matches', () => {
    expect(strengthByDay([entry()], '2026-12-03', '2026-12-04')).toEqual({});
    expect(strengthByDay([], '2026-12-01', '2026-12-01')).toEqual({});
  });
});
