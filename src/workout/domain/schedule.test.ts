import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTINES } from './defaults';
import {
  cleanRoutineTitle,
  daysOf,
  DEFAULT_SCHEDULE,
  defaultRoutine,
  inWeekOrder,
  legacyRoutineId,
  newRoutineId,
  nextScheduled,
  normalizeSchedule,
  scheduledRoutine,
  unschedule,
} from './schedule';
import { makeSet } from './testUtils';

const routines = DEFAULT_ROUTINES;
const MON = '2026-01-19';
const SAT = '2026-01-24';

describe('default schedule', () => {
  it('is the new split, with weekends resting', () => {
    expect(DEFAULT_SCHEDULE).toEqual({ mon: 'hamstring', tue: 'push', wed: 'pull', thu: 'squat', fri: 'upper', sat: null, sun: null });
    // Every planned routine exists among the seeded ones.
    for (const id of Object.values(DEFAULT_SCHEDULE)) if (id) expect(routines.map((r) => r.id)).toContain(id);
  });
  it('seeds five routines under their own ids, Upper titled Torso', () => {
    expect(routines.map((r) => [r.id, r.title])).toEqual([['push', 'PUSH'], ['pull', 'PULL'], ['squat', 'SQUAT'], ['upper', 'TORSO'], ['hamstring', 'HAMSTRING']]);
  });
  it('knows what a weekday meant before routines had ids', () => {
    expect(['mon', 'tue', 'wed', 'thu', 'fri'].map(legacyRoutineId)).toEqual(['push', 'pull', 'squat', 'upper', 'hamstring']);
    expect(legacyRoutineId('sat')).toBeUndefined();
    expect(legacyRoutineId(undefined)).toBeUndefined();
    expect(legacyRoutineId('__proto__')).toBeUndefined();
  });
});

describe('normalizeSchedule', () => {
  it('falls back to the default when nothing is stored and fills missing days with rest', () => {
    expect(normalizeSchedule(undefined)).toEqual(DEFAULT_SCHEDULE);
    expect(normalizeSchedule({ mon: 'push', tue: 5, wed: '' })).toEqual({ mon: 'push', tue: null, wed: null, thu: null, fri: null, sat: null, sun: null });
  });
});

describe('routine for a date', () => {
  it('follows the schedule and treats a deleted routine as rest', () => {
    expect(scheduledRoutine(DEFAULT_SCHEDULE, routines, MON)).toBe('hamstring');
    expect(scheduledRoutine(DEFAULT_SCHEDULE, routines, SAT)).toBeNull();
    expect(scheduledRoutine(DEFAULT_SCHEDULE, routines.filter((r) => r.id !== 'hamstring'), MON)).toBeNull();
  });
  it('finds the next planned routine across the weekend', () => {
    expect(nextScheduled(DEFAULT_SCHEDULE, routines, SAT)).toEqual({ date: '2026-01-26', dayKey: 'mon', routineId: 'hamstring' });
    expect(nextScheduled(DEFAULT_SCHEDULE, routines, MON)).toMatchObject({ dayKey: 'tue', routineId: 'push' });
    // A single training day comes round again a week later; an empty week has nothing next.
    const once = { ...normalizeSchedule({}), mon: 'push' };
    expect(nextScheduled(once, routines, MON)).toMatchObject({ date: '2026-01-26' });
    expect(nextScheduled(normalizeSchedule({}), routines, MON)).toBeUndefined();
  });
  it('opens the routine already being logged today before the planned one', () => {
    const base = { schedule: DEFAULT_SCHEDULE, routines, date: MON };
    expect(defaultRoutine({ ...base, daySets: [] })).toBe('hamstring');
    const daySets = [
      makeSet({ date: MON, routineId: 'pull', createdAt: 10 }),
      makeSet({ date: MON, routineId: 'squat', createdAt: 20 }),
      makeSet({ date: MON, routineId: 'push', createdAt: 30, deleted: true }),
      makeSet({ date: MON, routineId: 'gone', createdAt: 40 }), // its routine was deleted
    ];
    expect(defaultRoutine({ ...base, daySets })).toBe('squat');
    expect(defaultRoutine({ ...base, date: SAT, daySets: [] })).toBeNull();
    expect(defaultRoutine({ ...base, date: SAT, daySets: [makeSet({ date: SAT, routineId: 'pull' })] })).toBe('pull');
  });
});

describe('routine helpers', () => {
  it('orders routines as the week runs, unscheduled ones last', () => {
    const extra = { id: 'legs', title: 'Legs', exercises: [] };
    expect(inWeekOrder([...routines, extra], DEFAULT_SCHEDULE).map((r) => r.id)).toEqual(['hamstring', 'push', 'pull', 'squat', 'upper', 'legs']);
  });
  it('lists and frees the days of a routine', () => {
    const twice = { ...DEFAULT_SCHEDULE, sat: 'push' };
    expect(daysOf(twice, 'push')).toEqual(['tue', 'sat']);
    expect(unschedule(twice, 'push')).toEqual({ ...DEFAULT_SCHEDULE, tue: null });
  });
  it('makes ids the Sheet accepts and never reuses one', () => {
    expect(newRoutineId('Legs', [])).toBe('legs');
    expect(newRoutineId('Tren superior A', ['push'])).toBe('tren-superior-a');
    expect(newRoutineId('Glúteos & Core!', [])).toBe('gluteos-core');
    expect(newRoutineId('Push', ['push', 'push-2'])).toBe('push-3');
    expect(newRoutineId('日本', [])).toBe('routine');
    expect(newRoutineId('x'.repeat(80), ['a'])).toMatch(/^[a-z0-9-]{1,40}$/);
  });
  it('cleans titles', () => {
    expect(cleanRoutineTitle('  Upper   A ')).toBe('Upper A');
    expect(cleanRoutineTitle('   ')).toBe('');
    expect(cleanRoutineTitle('x'.repeat(50))).toHaveLength(30);
  });
});
