import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTINES } from './defaults';
import { makeSet } from './testUtils';
import {
  activeOrder,
  addToOrder,
  DEFAULT_WEEKLY_ORDER,
  defaultRoutine,
  doneThisWeek,
  inWeekOrder,
  moveInOrder,
  normalizeOrder,
  orderFromSchedule,
  removeFromOrder,
  suggestedRoutine,
  weekEnd,
  weekStart,
} from './weeklyOrder';

const routines = DEFAULT_ROUTINES;
const order = DEFAULT_WEEKLY_ORDER;
// The week of Monday 2026-01-19 .. Sunday 2026-01-25.
const MON = '2026-01-19';
const TUE = '2026-01-20';
const THU = '2026-01-22';
const SUN = '2026-01-25';
const did = (routineId: string, date: string, over = {}) => makeSet({ routineId, date, ...over });

describe('week', () => {
  it('starts on Monday and ends on Sunday', () => {
    expect([MON, TUE, THU, SUN].map(weekStart)).toEqual([MON, MON, MON, MON]);
    expect(weekStart('2026-01-26')).toBe('2026-01-26');
    expect(weekEnd(THU)).toBe(SUN);
    // Across a month and a year boundary.
    expect(weekStart('2026-03-01')).toBe('2026-02-23');
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
  });
  it('counts a routine as done from one live set logged this week', () => {
    const sets = [
      did('hamstring', MON),
      did('push', SUN),
      did('pull', '2026-01-18'), // last week's Sunday
      did('squat', '2026-01-26'), // next Monday
      did('upper', TUE, { deleted: true }),
    ];
    expect([...doneThisWeek(sets, THU)].sort()).toEqual(['hamstring', 'push']);
    expect(doneThisWeek([], THU).size).toBe(0);
  });
});

describe('default order', () => {
  it('is the split, made of seeded routines', () => {
    expect(order).toEqual(['hamstring', 'push', 'pull', 'squat', 'upper']);
    for (const id of order) expect(routines.map((r) => r.id)).toContain(id);
  });
});

describe('suggested routine', () => {
  const suggest = (sets: ReturnType<typeof makeSet>[], date: string, o: readonly string[] = order, list = routines) =>
    suggestedRoutine(o, list, doneThisWeek(sets, date));

  it('starts every week from the top', () => {
    expect(suggest([], MON)).toBe('hamstring');
    // Everything done last week counts for nothing on Monday.
    const lastWeek = order.map((id) => did(id, '2026-01-16'));
    expect(suggest(lastWeek, MON)).toBe('hamstring');
  });
  it('waits after a missed day instead of skipping ahead', () => {
    expect(suggest([], TUE)).toBe('hamstring');
    expect(suggest([did('hamstring', TUE)], THU)).toBe('push');
    expect(suggest([did('hamstring', MON), did('push', TUE)], THU)).toBe('pull');
  });
  it('skips a routine done out of turn and goes back to the first one missing', () => {
    expect(suggest([did('pull', MON)], TUE)).toBe('hamstring');
    expect(suggest([did('pull', MON), did('hamstring', TUE)], THU)).toBe('push');
    expect(suggest([did('pull', MON), did('hamstring', TUE), did('push', THU)], SUN)).toBe('squat');
  });
  it('has nothing to suggest once the week is complete, or with an empty order', () => {
    expect(suggest(order.map((id) => did(id, TUE)), SUN)).toBeNull();
    expect(suggest([], MON, [])).toBeNull();
  });
  it('ignores routines that are not in the order, and a deleted routine left in it', () => {
    expect(suggest([did('legs', MON)], TUE)).toBe('hamstring');
    const withoutHamstring = routines.filter((r) => r.id !== 'hamstring');
    expect(suggest([], MON, order, withoutHamstring)).toBe('push');
    expect(activeOrder(order, withoutHamstring)).toEqual(['push', 'pull', 'squat', 'upper']);
    expect(suggest([], MON, ['gone'])).toBeNull();
  });
});

describe('routine the Log opens with', () => {
  const base = { order, routines };
  it('is the suggestion while nothing is logged today', () => {
    expect(defaultRoutine({ ...base, date: MON, sets: [] })).toBe('hamstring');
    expect(defaultRoutine({ ...base, date: THU, sets: [did('hamstring', MON), did('push', TUE)] })).toBe('pull');
    expect(defaultRoutine({ ...base, date: SUN, sets: order.map((id) => did(id, TUE)) })).toBeNull();
  });
  it('is the routine of the latest set logged today', () => {
    const sets = [
      did('hamstring', MON),
      did('pull', TUE, { createdAt: 10 }),
      did('squat', TUE, { createdAt: 20 }),
      did('push', TUE, { createdAt: 30, deleted: true }),
      did('gone', TUE, { createdAt: 40 }), // its routine was deleted
    ];
    expect(defaultRoutine({ ...base, date: TUE, sets })).toBe('squat');
    // Also when the week is already complete, or the routine is not in the order.
    expect(defaultRoutine({ ...base, date: SUN, sets: order.map((id) => did(id, SUN)) })).toBe('upper');
    expect(defaultRoutine({ order: [], routines, date: MON, sets: [did('pull', MON)] })).toBe('pull');
  });
});

describe('stored order', () => {
  it('keeps routine ids once each, and tells nothing stored from an empty order', () => {
    expect(normalizeOrder(['push', 'pull', 'push', 5, '', null])).toEqual(['push', 'pull']);
    expect(normalizeOrder([])).toEqual([]);
    expect(normalizeOrder(undefined)).toBeUndefined();
    expect(normalizeOrder({ mon: 'push' })).toBeUndefined();
  });
  it('derives the order from a weekday schedule: Monday first, rest skipped, each routine once', () => {
    expect(orderFromSchedule({ mon: 'hamstring', tue: 'push', wed: 'pull', thu: 'squat', fri: 'upper', sat: null, sun: null })).toEqual(order);
    expect(orderFromSchedule({ sun: 'legs', fri: 'push', mon: null, tue: 'push', wed: '', thu: 7 })).toEqual(['push', 'legs']);
    expect(orderFromSchedule({})).toEqual([]);
    expect(orderFromSchedule(undefined)).toBeUndefined();
    expect(orderFromSchedule(['push'])).toBeUndefined();
  });
});

describe('editing the order', () => {
  it('lists routines as the week runs, the ones outside the order last', () => {
    const extra = { id: 'legs', title: 'Legs', exercises: [] };
    expect(inWeekOrder([...routines, extra], order).map((r) => r.id)).toEqual(['hamstring', 'push', 'pull', 'squat', 'upper', 'legs']);
    expect(inWeekOrder(routines, ['pull']).map((r) => r.id)).toEqual(['pull', 'push', 'squat', 'upper', 'hamstring']);
  });
  it('moves, adds and removes without ever duplicating', () => {
    expect(moveInOrder(order, 0, 1)).toEqual(['push', 'hamstring', 'pull', 'squat', 'upper']);
    expect(moveInOrder(order, 4, 3)).toEqual(['hamstring', 'push', 'pull', 'upper', 'squat']);
    expect(moveInOrder(order, 0, -1)).toEqual(order);
    expect(moveInOrder(order, 4, 5)).toEqual(order);
    expect(addToOrder(order, 'legs')).toEqual([...order, 'legs']);
    expect(addToOrder(order, 'push')).toEqual(order);
    expect(removeFromOrder(order, 'pull')).toEqual(['hamstring', 'push', 'squat', 'upper']);
    expect(removeFromOrder(order, 'nope')).toEqual(order);
  });
});
