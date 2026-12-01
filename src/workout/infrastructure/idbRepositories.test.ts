import 'fake-indexeddb/auto';
import { forceCloseDatabase } from 'fake-indexeddb';
import { openDB, unwrap } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { createWorkoutService, type WorkoutService } from '../application/workoutService';
import type { Ports } from '../application/ports';
import { makeSet } from '../domain/testUtils';
import { createDbSource, openGymDb } from './db';
import { createIdbPorts } from './idbRepositories';

let dbN = 0;
let ports: Ports;
let svc: WorkoutService;
let clock = 1000;

beforeEach(async () => {
  dbN += 1;
  clock = 1000;
  const db = await openGymDb(`test-${dbN}`);
  ports = createIdbPorts(db);
  let id = 0;
  svc = createWorkoutService(ports, { now: () => ++clock, newId: () => `id-${++id}` });
});

describe('set repository + outbox', () => {
  it('saves a set and queues one upsert in the outbox', async () => {
    const s = makeSet({ id: 'a' });
    await ports.sets.save(s);
    expect(await ports.sets.get('a')).toEqual(s);
    expect(await ports.outbox.listPending()).toEqual([{ id: 'a', seq: 1 }]);
  });
  it('soft delete keeps a tombstone, hides it from lists and queues a delete', async () => {
    await ports.sets.save(makeSet({ id: 'a', date: '2026-01-05' }));
    const del = await ports.sets.softDelete('a', 2000);
    expect(del).toMatchObject({ deleted: true, updatedAt: 2000 });
    expect(await ports.sets.listByDate('2026-01-05')).toEqual([]);
    expect(await ports.sets.listAll()).toEqual([]);
    expect(await ports.sets.listAll(true)).toHaveLength(1);
    expect(await ports.outbox.listPending()).toEqual([{ id: 'a', seq: 2 }]);
    expect(await ports.sets.softDelete('missing', 1)).toBeUndefined();
  });
  it('coalesces outbox entries per set and acknowledge removes only unchanged ones', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    const snapshot = await ports.outbox.listPending();
    await ports.sets.save(makeSet({ id: 'a', weight: 120 })); // re-queued after the snapshot
    await ports.sets.save(makeSet({ id: 'b' }));
    expect(await ports.outbox.count()).toBe(2);
    await ports.outbox.acknowledge(snapshot);
    expect((await ports.outbox.listPending()).map((e) => e.id).sort()).toEqual(['a', 'b']);
    await ports.outbox.acknowledge(await ports.outbox.listPending());
    expect(await ports.outbox.count()).toBe(0);
  });
  it('keeps an entry re-queued after its snapshot whatever the wall clock says', async () => {
    // Regression: entries used to be compared by Date.now(), so a re-queue in the same
    // millisecond (or after the device clock was corrected backwards) was acknowledged and lost.
    await ports.sets.save(makeSet({ id: 'a' }));
    const snapshot = await ports.outbox.listPending();
    await ports.sets.save(makeSet({ id: 'a', weight: 120 }));
    await ports.outbox.acknowledge(snapshot);
    expect((await ports.outbox.listPending()).map((e) => e.id)).toEqual(['a']);

    // The counter is persistent: it keeps growing after the outbox was emptied.
    await ports.outbox.acknowledge(await ports.outbox.listPending());
    await ports.sets.softDelete('a', 1);
    expect(await ports.outbox.listPending()).toEqual([{ id: 'a', seq: 3 }]);
  });
  it('applyRemote is last-write-wins and does not touch the outbox', async () => {
    await ports.sets.save(makeSet({ id: 'a', weight: 100, updatedAt: 500 }));
    await ports.outbox.acknowledge(await ports.outbox.listPending());
    const applied = await ports.sets.applyRemote([
      makeSet({ id: 'a', weight: 90, updatedAt: 400 }), // older: ignored
      makeSet({ id: 'b', weight: 50, updatedAt: 100 }), // new
    ]);
    expect(applied).toBe(1);
    expect((await ports.sets.get('a'))!.weight).toBe(100);
    expect(await ports.sets.get('b')).toBeDefined();
    expect(await ports.outbox.count()).toBe(0);
  });
});

describe('schema upgrade and sync state', () => {
  it('upgrades a v1 database without losing sets and adds the sync state store', async () => {
    const v1 = await openDB('upgrade-test', 1, {
      upgrade(db) {
        db.createObjectStore('sets', { keyPath: 'id' }).createIndex('by-date', 'date');
        for (const [name, keyPath] of [['outbox', 'id'], ['templates', 'dayKey'], ['prefs', 'key'], ['plans', 'date']]) {
          db.createObjectStore(name, { keyPath });
        }
      },
    });
    await v1.put('sets', makeSet({ id: 'old' }));
    v1.close();

    const upgraded = createIdbPorts(await openGymDb('upgrade-test'));
    expect(await upgraded.sets.get('old')).toBeDefined();
    expect(await upgraded.syncState.load()).toEqual({ url: '', token: '' });
    await upgraded.syncState.save({ url: 'https://x/exec', token: 't', cursor: 'c' });
    expect(await upgraded.syncState.load()).toEqual({ url: 'https://x/exec', token: 't', cursor: 'c' });
  });
  it('upgrades a v2 database to v3 keeping sets, sync state and the pending outbox in order', async () => {
    const v2 = await openDB('upgrade-v2-test', 2, {
      upgrade(db) {
        db.createObjectStore('sets', { keyPath: 'id' }).createIndex('by-date', 'date');
        for (const [name, keyPath] of [['outbox', 'id'], ['templates', 'dayKey'], ['prefs', 'key'], ['plans', 'date']]) {
          db.createObjectStore(name, { keyPath });
        }
        db.createObjectStore('meta');
      },
    });
    for (const id of ['first', 'second', 'synced']) await v2.put('sets', makeSet({ id }));
    await v2.put('outbox', { id: 'second', op: 'upsert', queuedAt: 2000 });
    await v2.put('outbox', { id: 'first', op: 'delete', queuedAt: 1000 });
    await v2.put('meta', { url: 'https://x/exec', token: 't', cursor: 'c' }, 'sync');
    await v2.put('prefs', { key: 'press plano', name: 'Press plano', unit: 'lb', unilateral: false });
    v2.close();

    const upgraded = createIdbPorts(await openGymDb('upgrade-v2-test'));
    expect((await upgraded.sets.listAll()).map((s) => s.id).sort()).toEqual(['first', 'second', 'synced']);
    expect(await upgraded.syncState.load()).toEqual({ url: 'https://x/exec', token: 't', cursor: 'c' });
    expect((await upgraded.prefs.get('press plano'))!.unit).toBe('lb');
    expect(await upgraded.outbox.listPending()).toEqual([{ id: 'first', seq: 1 }, { id: 'second', seq: 2 }]);
    // New entries continue after the migrated ones.
    await upgraded.sets.save(makeSet({ id: 'new' }));
    expect((await upgraded.outbox.listPending()).at(-1)).toEqual({ id: 'new', seq: 3 });
  });
  it('upgrades a v3 database to v4 giving each session plan the day template it was made for', async () => {
    const v3 = await openDB('upgrade-v3-test', 3, {
      upgrade(db) {
        db.createObjectStore('sets', { keyPath: 'id' }).createIndex('by-date', 'date');
        for (const [name, keyPath] of [['outbox', 'id'], ['templates', 'dayKey'], ['prefs', 'key'], ['plans', 'date']]) {
          db.createObjectStore(name, { keyPath });
        }
        db.createObjectStore('meta');
      },
    });
    // 2026-01-05 is a Monday but Tuesday's template was logged; 2026-01-07 (Wednesday) has no sets.
    await v3.put('sets', makeSet({ id: 'a', date: '2026-01-05', dayKey: 'tue' }));
    await v3.put('plans', { date: '2026-01-05', added: ['Dips'], removed: ['Pull over'] });
    await v3.put('plans', { date: '2026-01-07', added: ['Zancadas'], removed: [] });
    v3.close();

    const upgraded = createIdbPorts(await openGymDb('upgrade-v3-test'));
    expect(await upgraded.plans.get('2026-01-05', 'tue')).toEqual({ date: '2026-01-05', dayKey: 'tue', added: ['Dips'], removed: ['Pull over'] });
    expect(await upgraded.plans.get('2026-01-05', 'mon')).toBeUndefined();
    expect(await upgraded.plans.get('2026-01-07', 'wed')).toEqual({ date: '2026-01-07', dayKey: 'wed', added: ['Zancadas'], removed: [] });
    expect(await upgraded.sets.get('a')).toBeDefined();
  });
  it('switchRemote replaces the sync state and queues every stored set in one step', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    await ports.sets.save(makeSet({ id: 'b' }));
    await ports.sets.softDelete('b', 2000);
    await ports.outbox.acknowledge(await ports.outbox.listPending());
    await ports.syncState.save({ url: 'https://old/exec', token: 't', cursor: 'c', lastSyncAt: 5, ignoredRows: 2 });
    await ports.syncState.switchRemote({ url: 'https://new/exec', token: 't2' });
    expect(await ports.syncState.load()).toEqual({ url: 'https://new/exec', token: 't2' });
    expect((await ports.outbox.listPending()).map((e) => e.id).sort()).toEqual(['a', 'b']);
  });
});

describe('database connection', () => {
  it('closes for another tab that needs to upgrade, reports it, and reopens on the next use', async () => {
    const events: string[] = [];
    const source = createDbSource('blocking-test', (e) => events.push(e));
    const first = await source();
    expect(await source()).toBe(first);

    const newer = await openDB('blocking-test', 99); // another tab running a newer app version
    expect(events).toEqual(['blocking']);
    newer.close();
    // The old code cannot open a newer schema: the failure is reported, not swallowed, and retried.
    await expect(source()).rejects.toThrow();
    await expect(source()).rejects.toThrow();
  });
  it('reopens the database after the browser terminated the connection', async () => {
    const events: string[] = [];
    const source = createDbSource('terminated-test', (e) => events.push(e));
    const first = await source();
    await createIdbPorts(source).sets.save(makeSet({ id: 'a' }));
    forceCloseDatabase(unwrap(first) as never); // fires the `close` event of an abnormal close
    expect(events).toEqual(['terminated']);

    const ports2 = createIdbPorts(source);
    expect(await source()).not.toBe(first);
    expect(await ports2.sets.get('a')).toBeDefined();
  });
});

describe('templates', () => {
  it('seeds defaults and persists edits', async () => {
    const list = await ports.templates.list();
    expect(list.map((t) => t.dayKey)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(list[0].exercises[0]).toBe('Press plano');
    await ports.templates.save({ ...list[0], exercises: ['Solo'] });
    expect((await ports.templates.list())[0].exercises).toEqual(['Solo']);
    expect((await ports.templates.reset('mon')).exercises[0]).toBe('Press plano');
  });
});

describe('workout service', () => {
  const base = { date: '2026-01-05', dayKey: 'mon' as const, exercise: 'Press plano', unit: 'kg' as const };

  it('numbers sets per exercise and side', async () => {
    const a = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 8 });
    const b = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 7 });
    const l = await svc.logSet({ ...base, exercise: 'Jalón unilateral', side: 'left', weight: 30, reps: 10 });
    const r = await svc.logSet({ ...base, exercise: 'jalon unilateral', side: 'right', weight: 30, reps: 9 });
    expect([a.setNumber, b.setNumber, l.setNumber, r.setNumber]).toEqual([1, 2, 1, 1]);
  });
  it('updates and deletes sets', async () => {
    const s = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 8, note: 'x' });
    const u = await svc.updateSet(s.id, { reps: 10, note: '', rir: 2 });
    expect(u).toMatchObject({ reps: 10, rir: 2 });
    expect(u && 'note' in u).toBe(false);
    expect(u!.updatedAt).toBeGreaterThan(s.updatedAt);
    await svc.deleteSet(s.id);
    expect(await svc.updateSet(s.id, { reps: 1 })).toBeUndefined();
    expect(await svc.exerciseSetsOn(base.date, base.exercise)).toEqual([]);
  });
  it('gives concurrent logSet calls (double tap) distinct set numbers', async () => {
    const both = await Promise.all([
      svc.logSet({ ...base, side: 'both', weight: 80, reps: 8 }),
      svc.logSet({ ...base, side: 'both', weight: 80, reps: 8 }),
    ]);
    expect(both.map((s) => s.setNumber).sort()).toEqual([1, 2]);
  });
  it('stamps edits and deletes after the stored updatedAt even when the device clock is behind', async () => {
    // A record written by a device whose clock is ahead of this one (clock here is ~1000).
    await ports.sets.applyRemote([makeSet({ id: 'ahead', updatedAt: 90_000 })]);
    const edited = await svc.updateSet('ahead', { reps: 9 });
    expect(edited!.updatedAt).toBeGreaterThan(90_000);
    const deleted = await svc.deleteSet('ahead');
    expect(deleted!.updatedAt).toBeGreaterThan(edited!.updatedAt);
  });
  it('finds the previous session and prefills the next set', async () => {
    await svc.logSet({ ...base, date: '2026-01-05', side: 'both', weight: 80, reps: 8 });
    await svc.logSet({ ...base, date: '2026-01-05', side: 'both', weight: 85, reps: 6 });
    const prev = await svc.previousSession('press plano', '2026-01-12');
    expect(prev?.date).toBe('2026-01-05');
    expect(prev?.sets).toHaveLength(2);
    expect(await svc.previousSession('Press plano', '2026-01-05')).toBeUndefined();

    // first set of a new day mirrors set 1 of last session; then it follows the last set today
    expect(await svc.suggestNext('2026-01-12', 'Press plano', 'both', 'kg')).toEqual({ weight: 80, reps: 8 });
    await svc.logSet({ ...base, date: '2026-01-12', side: 'both', weight: 82.5, reps: 7 });
    expect(await svc.suggestNext('2026-01-12', 'Press plano', 'both', 'kg')).toMatchObject({ weight: 82.5, reps: 7 });
    // unit switch converts and rounds to the lb step
    expect((await svc.suggestNext('2026-01-12', 'Press plano', 'both', 'lb'))!.weight).toBe(180);
    expect(await svc.suggestNext('2026-01-12', 'Nunca', 'both', 'kg')).toBeUndefined();
  });
  it('prefills a unilateral set from the same set of the other side before looking at last week', async () => {
    const uni = { ...base, exercise: 'Jalón unilateral' };
    await svc.logSet({ ...uni, date: '2026-01-05', side: 'left', weight: 30, reps: 10, rir: 1 });
    await svc.logSet({ ...uni, date: '2026-01-05', side: 'right', weight: 30, reps: 10 });
    // New day: left starts from last week...
    expect(await svc.suggestNext('2026-01-12', uni.exercise, 'left', 'kg')).toEqual({ weight: 30, reps: 10 });
    await svc.logSet({ ...uni, date: '2026-01-12', side: 'left', weight: 35, reps: 8, rir: 2 });
    // ...and right mirrors today's left set 1 (used to offer last week's 30 x 10), without its RIR.
    expect(await svc.suggestNext('2026-01-12', uni.exercise, 'right', 'kg')).toEqual({ weight: 35, reps: 8 });
    await svc.logSet({ ...uni, date: '2026-01-12', side: 'right', weight: 35, reps: 7 });
    // No right set 2 yet: left set 2 follows left set 1.
    expect(await svc.suggestNext('2026-01-12', uni.exercise, 'left', 'kg')).toEqual({ weight: 35, reps: 8 });
    await svc.logSet({ ...uni, date: '2026-01-12', side: 'left', weight: 37.5, reps: 6 });
    expect(await svc.suggestNext('2026-01-12', uni.exercise, 'right', 'kg')).toEqual({ weight: 37.5, reps: 6 });
  });
  it('keeps a light weight when the suggestion is converted to the other unit', async () => {
    await svc.logSet({ ...base, exercise: 'Vuelos', side: 'both', weight: 1, reps: 15 });
    expect((await svc.suggestNext('2026-01-12', 'Vuelos', 'both', 'lb'))!.weight).toBe(2); // was 0
  });
  it('renumbers a set moved to the other side after the sets already there', async () => {
    const uni = { ...base, exercise: 'Jalón unilateral' };
    await svc.logSet({ ...uni, side: 'left', weight: 30, reps: 10 });
    const l2 = await svc.logSet({ ...uni, side: 'left', weight: 30, reps: 9 });
    await svc.logSet({ ...uni, side: 'right', weight: 30, reps: 10 });
    await svc.logSet({ ...uni, side: 'right', weight: 30, reps: 9 });
    // Regression: left 2 edited to "right" kept number 2, duplicating right 2.
    expect((await svc.updateSet(l2.id, { side: 'right' }))!.setNumber).toBe(3);
    // An edit that keeps the side keeps the number.
    expect((await svc.updateSet(l2.id, { reps: 8 }))!.setNumber).toBe(3);
  });
  it('remembers per-exercise prefs regardless of spelling', async () => {
    expect(await svc.getPrefs('Jalón uni')).toMatchObject({ unit: 'kg', unilateral: false });
    await svc.savePrefs('Jalón uni', { unit: 'lb', unilateral: true });
    expect(await svc.getPrefs('jalon UNI')).toMatchObject({ unit: 'lb', unilateral: true });
  });
  it('builds a session with swaps and extras, and a catalog that includes logged names', async () => {
    const s0 = await svc.getSession('2026-01-05', 'mon');
    expect(s0.exercises).toHaveLength(8);
    await svc.swapExercise('2026-01-05', 'mon', 'Press plano', 'Press máquina');
    await svc.addExtraExercise('2026-01-05', 'mon', 'Dips');
    const s1 = await svc.getSession('2026-01-05', 'mon');
    expect(s1.exercises).not.toContain('Press plano');
    expect(s1.exercises[0]).toBe('Press máquina'); // takes the place of the exercise it replaced
    expect(s1.exercises.at(-1)).toBe('Dips');
    // Regression: the plan was keyed by date only, so Monday's swap showed up on Tuesday's template.
    const other = await svc.getSession('2026-01-05', 'tue');
    expect(other.exercises).not.toContain('Press máquina');
    expect(other.exercises).not.toContain('Dips');
    await svc.logSet({ ...base, exercise: 'Fondos raros', side: 'both', weight: 0, reps: 10 });
    expect(await svc.getCatalog()).toContain('Fondos raros');
    expect(await svc.canonicalName('press   PLANO')).toBe('Press plano');
  });
});
