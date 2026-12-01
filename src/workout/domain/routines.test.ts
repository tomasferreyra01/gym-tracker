import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTINES } from './defaults';
import { cleanRoutineTitle, legacyRoutineId, newRoutineId } from './routines';

describe('routines', () => {
  it('seeds five routines under their own ids, Upper titled Torso', () => {
    expect(DEFAULT_ROUTINES.map((r) => [r.id, r.title])).toEqual([['push', 'PUSH'], ['pull', 'PULL'], ['squat', 'SQUAT'], ['upper', 'TORSO'], ['hamstring', 'HAMSTRING']]);
  });
  it('knows what a weekday meant before routines had ids', () => {
    expect(['mon', 'tue', 'wed', 'thu', 'fri'].map(legacyRoutineId)).toEqual(['push', 'pull', 'squat', 'upper', 'hamstring']);
    expect(legacyRoutineId('sat')).toBeUndefined();
    expect(legacyRoutineId(undefined)).toBeUndefined();
    expect(legacyRoutineId('__proto__')).toBeUndefined();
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
