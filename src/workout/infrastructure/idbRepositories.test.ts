import 'fake-indexeddb/auto';
import { forceCloseDatabase } from 'fake-indexeddb';
import { openDB, unwrap } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { createWorkoutService, type WorkoutService } from '../application/workoutService';
import type { Ports } from '../application/ports';
import { DEFAULT_WEEKLY_ORDER } from '../domain/weeklyOrder';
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

describe('importRecords', () => {
  it('stores new and strictly newer records, queues each, and skips the rest', async () => {
    await ports.sets.save(makeSet({ id: 'a', weight: 100, updatedAt: 500 }));
    await ports.sets.save(makeSet({ id: 'same', updatedAt: 500 }));
    await ports.sets.save(makeSet({ id: 'gone', updatedAt: 100 }));
    await ports.outbox.acknowledge(await ports.outbox.listPending());
    const outcome = await ports.sets.importRecords([
      makeSet({ id: 'a', weight: 90, updatedAt: 400 }), // older
      makeSet({ id: 'same', weight: 1, updatedAt: 500 }), // equal
      makeSet({ id: 'gone', deleted: true, updatedAt: 200 }), // newer tombstone for a stored set
      makeSet({ id: 'new', updatedAt: 10 }),
      makeSet({ id: 'ghost', deleted: true, updatedAt: 10 }), // tombstone of an unknown id
    ]);
    expect(outcome).toEqual({ written: 2, notNewer: 2, tombstonesSkipped: 1 });
    expect((await ports.sets.get('a'))!.weight).toBe(100);
    expect((await ports.sets.get('gone'))!.deleted).toBe(true);
    expect(await ports.sets.get('ghost')).toBeUndefined();
    expect((await ports.outbox.listPending()).map((e) => e.id).sort()).toEqual(['gone', 'new']);
  });

  it('keeps the outbox counter monotonic across batches', async () => {
    await ports.sets.save(makeSet({ id: 'first' }));
    await ports.outbox.acknowledge(await ports.outbox.listPending()); // counter is now 1
    const many = Array.from({ length: 1200 }, (_, i) => makeSet({ id: `s${i}`, updatedAt: 1 }));
    expect((await ports.sets.importRecords(many)).written).toBe(1200);
    const seqs = (await ports.outbox.listPending()).map((e) => e.seq).sort((x, y) => x - y);
    expect(seqs).toHaveLength(1200);
    expect(seqs[0]).toBe(2);
    expect(seqs[1199]).toBe(1201);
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
    expect(await upgraded.syncState.load()).toEqual({});
    await upgraded.syncState.save({ owner: 'u1', cursor: 'c' });
    expect(await upgraded.syncState.load()).toEqual({ owner: 'u1', cursor: 'c' });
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
    // (v5 then queues every set again: the two that were waiting stay first, in their order.)
    expect(await upgraded.outbox.listPending()).toEqual([{ id: 'first', seq: 3 }, { id: 'second', seq: 4 }, { id: 'synced', seq: 5 }]);
    // New entries continue after the migrated ones.
    await upgraded.sets.save(makeSet({ id: 'new' }));
    expect((await upgraded.outbox.listPending()).at(-1)).toEqual({ id: 'new', seq: 6 });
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

    // (v5 then names the templates by routine: Tuesday's was Pull, Wednesday's Squat.)
    const upgraded = createIdbPorts(await openGymDb('upgrade-v3-test'));
    expect(await upgraded.plans.get('2026-01-05', 'pull')).toEqual({ date: '2026-01-05', routineId: 'pull', added: ['Dips'], removed: ['Pull over'] });
    expect(await upgraded.plans.get('2026-01-05', 'push')).toBeUndefined();
    expect(await upgraded.plans.get('2026-01-07', 'squat')).toEqual({ date: '2026-01-07', routineId: 'squat', added: ['Zancadas'], removed: [] });
    expect(await upgraded.sets.get('a')).toMatchObject({ dayKey: 'mon', routineId: 'pull' });
  });
  it('upgrades a v4 database to v5: routines get ids, sets their routine, and the default weekly order applies', async () => {
    const v4 = await openDB('upgrade-v4-test', 4, {
      upgrade(db) {
        db.createObjectStore('sets', { keyPath: 'id' }).createIndex('by-date', 'date');
        for (const [name, keyPath] of [['outbox', 'id'], ['templates', 'dayKey'], ['prefs', 'key'], ['plans', 'id']]) {
          db.createObjectStore(name, { keyPath });
        }
        db.createObjectStore('meta');
      },
    });
    // What the app stored while the weekday was the routine: Mon Push, Tue Pull … Fri Hamstring.
    const old = (over: Record<string, unknown>) => {
      const { routineId: _routineId, ...set } = makeSet(over);
      return set;
    };
    await v4.put('sets', old({ id: 'push-1', date: '2026-01-12', dayKey: 'mon', updatedAt: 500 }));
    await v4.put('sets', old({ id: 'ham-1', date: '2026-01-16', dayKey: 'fri', exercise: 'Curl femoral', updatedAt: 600 }));
    await v4.put('sets', old({ id: 'ham-2', date: '2026-01-16', dayKey: 'fri', exercise: 'Curl femoral', setNumber: 2, updatedAt: 601, deleted: true }));
    // Saturday 2026-01-17 trained with Wednesday's template (weekends had no day of their own).
    await v4.put('sets', old({ id: 'sat-squat', date: '2026-01-17', dayKey: 'wed', exercise: 'Prensa', updatedAt: 700 }));
    await v4.put('templates', { dayKey: 'mon', title: 'PUSH', exercises: ['Press plano', 'Fondos'] }); // edited list
    await v4.put('templates', { dayKey: 'tue', title: 'PULL', exercises: ['Pull over'] });
    await v4.put('templates', { dayKey: 'wed', title: 'Piernas', exercises: ['Prensa'] }); // hand-made title (as if)
    await v4.put('templates', { dayKey: 'thu', title: 'UPPER', exercises: ['Remo libre', 'Dips'] });
    await v4.put('templates', { dayKey: 'fri', title: 'HAMSTRING', exercises: ['Peso muerto', 'Curl femoral'] }); // reordered
    await v4.put('plans', { id: '2026-01-16|fri', date: '2026-01-16', dayKey: 'fri', added: ['Hip thrust'], removed: [], swaps: [{ from: 'Abductor', to: 'Aductor' }] });
    await v4.put('plans', { id: '2026-01-12|mon', date: '2026-01-12', dayKey: 'mon', added: [], removed: ['Abs'] });
    await v4.put('outbox', { id: 'push-1', seq: 7 }); // still waiting for sync
    await v4.put('meta', 7, 'outboxSeq');
    await v4.put('meta', { url: 'https://x/exec', token: 't', cursor: 'c' }, 'sync');
    await v4.put('prefs', { key: 'curl femoral', name: 'Curl femoral', unit: 'lb', unilateral: false });
    v4.close();

    const upgraded = createIdbPorts(await openGymDb('upgrade-v4-test'));

    // Routines keep the user's lists under the routine their weekday meant; only the untouched
    // default title of Upper becomes Torso.
    expect(await upgraded.templates.list()).toEqual([
      { id: 'push', title: 'PUSH', exercises: ['Press plano', 'Fondos'] },
      { id: 'pull', title: 'PULL', exercises: ['Pull over'] },
      { id: 'squat', title: 'Piernas', exercises: ['Prensa'] },
      { id: 'upper', title: 'TORSO', exercises: ['Remo libre', 'Dips'] },
      { id: 'hamstring', title: 'HAMSTRING', exercises: ['Peso muerto', 'Curl femoral'] },
    ]);

    // Every set (tombstones too) keeps its data, gains its routine, and its dayKey is the weekday.
    const sets = Object.fromEntries((await upgraded.sets.listAll(true)).map((s) => [s.id, s]));
    expect(Object.keys(sets).sort()).toEqual(['ham-1', 'ham-2', 'push-1', 'sat-squat']);
    expect(sets['push-1']).toEqual(makeSet({ ...sets['push-1'], id: 'push-1', date: '2026-01-12', dayKey: 'mon', routineId: 'push', updatedAt: 501 }));
    expect(sets['ham-1']).toMatchObject({ dayKey: 'fri', routineId: 'hamstring', exercise: 'Curl femoral', weight: 100, reps: 5, updatedAt: 601 });
    expect(sets['ham-2']).toMatchObject({ routineId: 'hamstring', deleted: true, updatedAt: 602 });
    expect(sets['sat-squat']).toMatchObject({ dayKey: 'sat', routineId: 'squat', updatedAt: 701 });

    // All of them are queued again (the Sheet needs the new column), after the existing counter.
    const pending = await upgraded.outbox.listPending();
    expect(pending).toEqual([{ id: 'push-1', seq: 8 }, { id: 'ham-1', seq: 9 }, { id: 'ham-2', seq: 10 }, { id: 'sat-squat', seq: 11 }]);

    // Session plans follow their routine.
    expect(await upgraded.plans.get('2026-01-16', 'hamstring')).toEqual({
      date: '2026-01-16',
      routineId: 'hamstring',
      added: ['Hip thrust'],
      removed: [],
      swaps: [{ from: 'Abductor', to: 'Aductor' }],
    });
    expect(await upgraded.plans.get('2026-01-12', 'push')).toEqual({ date: '2026-01-12', routineId: 'push', added: [], removed: ['Abs'] });

    // The split the user moved to; sync settings and prefs are untouched.
    expect(await upgraded.weeklyOrder.load()).toEqual(['hamstring', 'push', 'pull', 'squat', 'upper']);
    expect(await upgraded.syncState.load()).toEqual({ url: 'https://x/exec', token: 't', cursor: 'c' });
    expect((await upgraded.prefs.get('curl femoral'))!.unit).toBe('lb');

    // Monday 2026-01-19 now opens Hamstring, whose previous session is Friday's, not Monday's Push.
    const service = createWorkoutService(upgraded, { now: () => 5000, newId: () => 'new' });
    const plan = await service.getDayPlan('2026-01-19');
    expect(plan.routineId).toBe('hamstring');
    expect(await service.getSession('2026-01-19', 'hamstring')).toEqual(['Peso muerto', 'Curl femoral']);
    expect((await service.previousSession('Curl femoral', '2026-01-19'))?.date).toBe('2026-01-16');
    const logged = await service.logSet({ date: '2026-01-19', routineId: 'hamstring', exercise: 'Curl femoral', side: 'both', weight: 110, unit: 'kg', reps: 5 });
    expect(logged).toMatchObject({ dayKey: 'mon', routineId: 'hamstring' });
    const board = await service.getDashboard('2026-01-19', 'hamstring', ['Curl femoral']);
    expect(board.summary.volumeChange).toBeCloseTo(0.1, 5); // against Friday's 100 x 5
  });
  it('completes a partly stored set of routines while upgrading, and leaves an empty one to be seeded', async () => {
    const open = (name: string) =>
      openDB(name, 4, {
        upgrade(db) {
          db.createObjectStore('sets', { keyPath: 'id' }).createIndex('by-date', 'date');
          for (const [store, keyPath] of [['outbox', 'id'], ['templates', 'dayKey'], ['prefs', 'key'], ['plans', 'id']]) db.createObjectStore(store, { keyPath });
          db.createObjectStore('meta');
        },
      });
    const partial = await open('upgrade-v4-partial');
    await partial.put('templates', { dayKey: 'fri', title: 'HAMSTRING', exercises: ['Solo'] });
    partial.close();
    const routines = await createIdbPorts(await openGymDb('upgrade-v4-partial')).templates.list();
    expect(routines.map((r) => r.id)).toEqual(['push', 'pull', 'squat', 'upper', 'hamstring']);
    expect(routines[4].exercises).toEqual(['Solo']);

    (await open('upgrade-v4-empty')).close();
    const seeded = createIdbPorts(await openGymDb('upgrade-v4-empty'));
    expect((await seeded.templates.list()).map((r) => r.title)).toEqual(['PUSH', 'PULL', 'SQUAT', 'TORSO', 'HAMSTRING']);
    expect(await seeded.outbox.count()).toBe(0);
  });

  describe('account data', () => {
    const OWNED = { owner: 'u1', cursor: 'c', lastSyncAt: 5, ignoredRows: 2, rejected: { x: 'weight' } };

    async function seed() {
      await ports.sets.save(makeSet({ id: 'a' }));
      await ports.sets.save(makeSet({ id: 'b' }));
      await ports.sets.softDelete('b', 2000);
      await ports.outbox.acknowledge(await ports.outbox.listPending());
      await ports.plans.save({ date: '2026-01-05', routineId: 'push', exercises: [] } as never);
      await ports.prefs.save({ key: 'bench press' } as never);
      await ports.templates.save({ id: 'custom', title: 'CUSTOM', exercises: ['X'] });
      await ports.weeklyOrder.save(['custom', 'push']);
      await ports.syncState.save(OWNED);
    }
    const settingsKept = async () => {
      expect(await ports.prefs.get('bench press')).toBeDefined();
      expect((await ports.templates.list()).map((r) => r.id)).toContain('custom');
      expect((await ports.weeklyOrder.load())[0]).toBe('custom');
    };

    it('adoptLocalData claims the stored sets for the owner and queues every one of them, tombstones included', async () => {
      await seed();
      await ports.syncState.adoptLocalData({ id: 'u2', email: 'u2@example.com' });
      expect(await ports.syncState.load()).toEqual({ owner: 'u2', ownerEmail: 'u2@example.com' });
      expect((await ports.outbox.listPending()).map((e) => e.id).sort()).toEqual(['a', 'b']);
      expect(await ports.sets.listAll(true)).toHaveLength(2);
    });

    it('replaceOwner wipes sets, outbox, plans and bookkeeping for the new owner and keeps device settings', async () => {
      await seed();
      await ports.sets.save(makeSet({ id: 'queued' }));
      await ports.syncState.replaceOwner({ id: 'u2', email: 'u2@example.com' }, 2); // one queued, one refused (OWNED.rejected)
      expect(await ports.sets.listAll(true)).toEqual([]);
      expect(await ports.outbox.count()).toBe(0);
      expect(await ports.plans.get('2026-01-05', 'push')).toBeUndefined();
      expect(await ports.syncState.load()).toEqual({ owner: 'u2', ownerEmail: 'u2@example.com' });
      await settingsKept();
    });

    it('clearAccountData wipes the same data and leaves no owner', async () => {
      await seed();
      await ports.sets.save(makeSet({ id: 'queued' }));
      await ports.syncState.clearAccountData(2);
      expect(await ports.sets.listAll(true)).toEqual([]);
      expect(await ports.outbox.count()).toBe(0);
      expect(await ports.plans.get('2026-01-05', 'push')).toBeUndefined();
      expect(await ports.syncState.load()).toEqual({});
      await settingsKept();
    });

    it.each(['replaceOwner', 'clearAccountData'] as const)('%s changes nothing when more sets are unsynced than were agreed to', async (method) => {
      await seed();
      await ports.sets.save(makeSet({ id: 'queued-1' })); // waiting in the outbox
      await ports.syncState.save({ ...OWNED, rejected: { x: 'weight' } }); // and one refused by the server
      const wipe = (allowed?: number) =>
        method === 'replaceOwner' ? ports.syncState.replaceOwner({ id: 'u2', email: 'u2@example.com' }, allowed) : ports.syncState.clearAccountData(allowed);

      await expect(wipe()).rejects.toMatchObject({ name: 'UnsyncedDataError', count: 2 });
      await expect(wipe(1)).rejects.toMatchObject({ name: 'UnsyncedDataError', count: 2 });
      expect(await ports.sets.listAll(true)).toHaveLength(3);
      expect(await ports.outbox.count()).toBe(1);
      expect(await ports.plans.get('2026-01-05', 'push')).toBeDefined();
      expect(await ports.syncState.load()).toEqual({ ...OWNED, rejected: { x: 'weight' } });

      await wipe(2);
      expect(await ports.sets.listAll(true)).toEqual([]);
    });

    it('keeps the outbox counter growing across a wipe, so a stale entry can never look newer than a fresh one', async () => {
      await ports.sets.save(makeSet({ id: 'a' }));
      const [before] = await ports.outbox.listPending();
      await ports.syncState.clearAccountData(1);
      await ports.sets.save(makeSet({ id: 'a' }));
      const [after] = await ports.outbox.listPending();
      expect(after.seq).toBeGreaterThan(before.seq);
    });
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
    expect(list.map((t) => t.id)).toEqual(['push', 'pull', 'squat', 'upper', 'hamstring']);
    expect(list[0].exercises[0]).toBe('Press plano');
    await ports.templates.save({ ...list[0], exercises: ['Solo'] });
    expect((await ports.templates.list())[0].exercises).toEqual(['Solo']);
    expect((await ports.templates.reset('push'))!.exercises[0]).toBe('Press plano');
  });
  it('creates, renames and deletes routines, taking a deleted one out of the weekly order', async () => {
    const legs = (await svc.createRoutine('  Legs  B '))!;
    expect(legs).toEqual({ id: 'legs-b', title: 'Legs B', exercises: [] });
    expect((await svc.createRoutine('Legs B'))!.id).toBe('legs-b-2'); // same title, its own id
    expect(await svc.createRoutine('   ')).toBeUndefined();
    await svc.saveRoutine({ ...legs, title: 'Lower' });
    // The seeded routines come first, in their usual order; the user's follow by title.
    expect((await svc.getRoutines()).map((r) => r.title)).toEqual(['PUSH', 'PULL', 'SQUAT', 'TORSO', 'HAMSTRING', 'Legs B', 'Lower']);
    expect(await ports.templates.reset('legs-b')).toBeUndefined(); // nothing to reset to

    await svc.saveWeeklyOrder(['legs-b', ...DEFAULT_WEEKLY_ORDER]);
    await svc.logSet({ date: '2026-01-24', routineId: 'legs-b', exercise: 'Prensa', side: 'both', weight: 100, unit: 'kg', reps: 8 });
    expect(await svc.deleteRoutine('legs-b')).toEqual(DEFAULT_WEEKLY_ORDER);
    expect(await svc.getWeeklyOrder()).toEqual(DEFAULT_WEEKLY_ORDER);
    expect((await svc.getRoutines()).map((r) => r.id)).not.toContain('legs-b');
    expect(await svc.getSession('2026-01-24', 'legs-b')).toEqual([]);
    expect((await svc.getDaySets('2026-01-24'))[0].routineId).toBe('legs-b'); // its sets stay
  });
});

describe('weekly order', () => {
  const log = (date: string, routineId: string) => svc.logSet({ date, routineId, exercise: 'Remo T', side: 'both', weight: 50, unit: 'kg', reps: 8 });

  it('starts from the default order on a fresh install and remembers changes, an emptied order included', async () => {
    expect(await ports.weeklyOrder.load()).toEqual(DEFAULT_WEEKLY_ORDER);
    await ports.weeklyOrder.save(['push', 'pull', 'push']);
    expect(await ports.weeklyOrder.load()).toEqual(['push', 'pull']);
    await ports.weeklyOrder.save([]);
    expect(await ports.weeklyOrder.load()).toEqual([]);
  });
  it('turns a stored weekday schedule into the order it stood for, once, and drops it', async () => {
    const db = await openGymDb(`order-${dbN}`);
    const meta = () => db.getAllKeys('meta');
    await db.put('meta', { mon: 'hamstring', tue: 'push', wed: 'pull', thu: 'squat', fri: 'upper', sat: null, sun: null } as never, 'schedule');
    const migrated = createIdbPorts(db);
    expect(await migrated.weeklyOrder.load()).toEqual(['hamstring', 'push', 'pull', 'squat', 'upper']);
    expect(await meta()).toEqual(['weeklyOrder']);

    // A schedule the user had changed: Monday first, rest skipped, a routine done twice kept once.
    await db.clear('meta');
    await db.put('meta', { mon: null, tue: 'pull', wed: 'push', thu: 'pull', fri: null, sat: 'legs', sun: null } as never, 'schedule');
    expect(await migrated.weeklyOrder.load()).toEqual(['pull', 'push', 'legs']);
    expect(await meta()).toEqual(['weeklyOrder']);

    // An order already stored wins over a schedule left behind, which is then ignored.
    await db.put('meta', { mon: 'squat' } as never, 'schedule');
    expect(await migrated.weeklyOrder.load()).toEqual(['pull', 'push', 'legs']);
    db.close();
  });
  it('suggests the first routine not done this week, whatever the weekday, and reads sets by date range', async () => {
    // Week of Monday 2026-01-19. Last week's sets count for nothing.
    await log('2026-01-18', 'hamstring');
    expect(await svc.getDayPlan('2026-01-19')).toMatchObject({ routineId: 'hamstring', suggested: 'hamstring', order: DEFAULT_WEEKLY_ORDER });
    expect((await svc.getDayPlan('2026-01-20')).routineId).toBe('hamstring'); // Monday missed: it waits
    await log('2026-01-20', 'hamstring');
    await log('2026-01-21', 'push');
    const thursday = await svc.getDayPlan('2026-01-22');
    expect(thursday).toMatchObject({ routineId: 'pull', suggested: 'pull' });
    expect([...thursday.done].sort()).toEqual(['hamstring', 'push']);
    expect((await ports.sets.listBetween('2026-01-19', '2026-01-25')).map((s) => s.date)).toEqual(['2026-01-20', '2026-01-21']);

    // Today's routine stays open while the next one is already the suggestion.
    const set = await log('2026-01-22', 'squat');
    expect(set.dayKey).toBe('thu'); // the weekday is the real one, the routine is what was picked
    expect(await svc.getDayPlan('2026-01-22')).toMatchObject({ routineId: 'squat', suggested: 'pull' });
    await svc.deleteSet(set.id);
    expect((await svc.getDayPlan('2026-01-22')).routineId).toBe('pull');

    // Week complete: nothing to suggest; next Monday starts from the top again.
    for (const id of ['pull', 'squat', 'upper']) await log('2026-01-23', id);
    expect(await svc.getDayPlan('2026-01-25')).toMatchObject({ routineId: null, suggested: null });
    expect((await svc.getDayPlan('2026-01-26')).routineId).toBe('hamstring');
  });
});

describe('workout service', () => {
  const base = { date: '2026-01-05', routineId: 'push', exercise: 'Press plano', unit: 'kg' as const };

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
    expect(await svc.getDaySets(base.date)).toEqual([]);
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
    const s0 = await svc.getSession('2026-01-05', 'push');
    expect(s0).toHaveLength(8);
    await svc.swapExercise('2026-01-05', 'push', 'Press plano', 'Press máquina');
    await svc.addExtraExercise('2026-01-05', 'push', 'Dips');
    const s1 = await svc.getSession('2026-01-05', 'push');
    expect(s1).not.toContain('Press plano');
    expect(s1[0]).toBe('Press máquina'); // takes the place of the exercise it replaced
    expect(s1.at(-1)).toBe('Dips');
    // Regression: the plan was keyed by date only, so a swap made on Push showed up on Pull.
    const other = await svc.getSession('2026-01-05', 'pull');
    expect(other).not.toContain('Press máquina');
    expect(other).not.toContain('Dips');
    await svc.logSet({ ...base, exercise: 'Fondos raros', side: 'both', weight: 0, reps: 10 });
    expect(await svc.getCatalog()).toContain('Fondos raros');
    expect(await svc.canonicalName('press   PLANO')).toBe('Press plano');
  });
});

describe('drop sets', () => {
  const base = { date: '2026-01-05', routineId: 'push', exercise: 'Press plano', unit: 'kg' as const };
  const queued = async () => (await ports.outbox.listPending()).map((e) => e.id);

  it('gives a drop the number and side of its set and the next drop position, never a set number of its own', async () => {
    const s1 = await svc.logSet({ ...base, side: 'both', weight: 72.5, reps: 9 });
    const d1 = await svc.logDrop(s1.id, { weight: 57.5, unit: 'kg', reps: 6 });
    // A drop added from the previous drop joins the same set.
    const d2 = await svc.logDrop(d1!.id, { weight: 45, unit: 'kg', reps: 6, rir: 0, note: 'burn' });
    expect(d1).toMatchObject({ setNumber: 1, drop: 1, side: 'both', date: base.date, dayKey: 'mon', routineId: 'push', exercise: 'Press plano' });
    expect(d2).toMatchObject({ setNumber: 1, drop: 2, rir: 0, note: 'burn' });
    expect('drop' in s1).toBe(false);
    // The next set is number 2: three rows, one set.
    expect((await svc.logSet({ ...base, side: 'both', weight: 72.5, reps: 8 })).setNumber).toBe(2);
    expect((await svc.getDaySets(base.date)).map((s) => [s.setNumber, s.drop ?? 0])).toEqual([[1, 0], [1, 1], [1, 2], [2, 0]]);
    expect(await queued()).toEqual([s1.id, d1!.id, d2!.id, 'id-4']);
  });
  it('gives concurrent drops (double tap) distinct positions', async () => {
    const s = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 8 });
    const both = await Promise.all([svc.logDrop(s.id, { weight: 60, unit: 'kg', reps: 8 }), svc.logDrop(s.id, { weight: 60, unit: 'kg', reps: 8 })]);
    expect(both.map((d) => d!.drop).sort()).toEqual([1, 2]);
  });
  it('keeps the drops of a unilateral set on its side', async () => {
    const uni = { ...base, exercise: 'Jalón unilateral' };
    await svc.logSet({ ...uni, side: 'left', weight: 30, reps: 10 });
    const r1 = await svc.logSet({ ...uni, side: 'right', weight: 30, reps: 10 });
    expect(await svc.logDrop(r1.id, { weight: 25, unit: 'kg', reps: 8 })).toMatchObject({ side: 'right', setNumber: 1, drop: 1 });
    // The left set has no drop of its own to take: its first one is drop 1 too.
    const left = (await svc.getDaySets(base.date)).find((s) => s.side === 'left')!;
    expect(await svc.logDrop(left.id, { weight: 25, unit: 'kg', reps: 8 })).toMatchObject({ side: 'left', setNumber: 1, drop: 1 });
  });
  it('refuses a drop for a set that is gone, and beyond the most a set can have', async () => {
    const s = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 8 });
    for (let n = 1; n <= 20; n += 1) expect((await svc.logDrop(s.id, { weight: 10, unit: 'kg', reps: 5 }))!.drop).toBe(n);
    expect(await svc.logDrop(s.id, { weight: 10, unit: 'kg', reps: 5 })).toBeUndefined();
    await svc.deleteSet(s.id);
    expect(await svc.logDrop(s.id, { weight: 10, unit: 'kg', reps: 5 })).toBeUndefined();
    expect(await svc.logDrop('missing', { weight: 10, unit: 'kg', reps: 5 })).toBeUndefined();
  });
  it('deletes the drops with their main segment, each as its own tombstone, and nothing else', async () => {
    const s1 = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 8 });
    const d1 = await svc.logDrop(s1.id, { weight: 65, unit: 'kg', reps: 8 });
    const d2 = await svc.logDrop(s1.id, { weight: 50, unit: 'kg', reps: 8 });
    const s2 = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 7 });
    const d3 = await svc.logDrop(s2.id, { weight: 65, unit: 'kg', reps: 7 });
    await ports.outbox.acknowledge(await ports.outbox.listPending());

    await svc.deleteSet(s1.id);
    expect((await svc.getDaySets(base.date)).map((s) => s.id)).toEqual([s2.id, d3!.id]);
    for (const id of [s1.id, d1!.id, d2!.id]) {
      const gone = await ports.sets.get(id);
      expect(gone).toMatchObject({ deleted: true });
      expect(gone!.updatedAt).toBeGreaterThan(d2!.updatedAt);
    }
    expect((await queued()).sort()).toEqual([s1.id, d1!.id, d2!.id].sort());
  });
  it('deletes one drop without touching its set or the other drops', async () => {
    const s = await svc.logSet({ ...base, side: 'both', weight: 80, reps: 8 });
    const d1 = await svc.logDrop(s.id, { weight: 65, unit: 'kg', reps: 8 });
    const d2 = await svc.logDrop(s.id, { weight: 50, unit: 'kg', reps: 8 });
    await svc.deleteSet(d1!.id);
    expect((await svc.getDaySets(base.date)).map((x) => x.id)).toEqual([s.id, d2!.id]);
    // The position of the deleted drop is not handed out again while a later one exists.
    expect((await svc.logDrop(s.id, { weight: 40, unit: 'kg', reps: 8 }))!.drop).toBe(3);
  });
  it('moves the drops with a set that changes side, and never lets a drop leave its set', async () => {
    const uni = { ...base, exercise: 'Jalón unilateral' };
    const l1 = await svc.logSet({ ...uni, side: 'left', weight: 30, reps: 10 });
    const drop = await svc.logDrop(l1.id, { weight: 25, unit: 'kg', reps: 8 });
    await svc.logSet({ ...uni, side: 'right', weight: 30, reps: 10 });
    await ports.outbox.acknowledge(await ports.outbox.listPending());

    // Editing a drop: its numbers change, its place does not.
    expect(await svc.updateSet(drop!.id, { side: 'right', reps: 9 })).toMatchObject({ side: 'left', setNumber: 1, drop: 1, reps: 9 });
    // Moving the set to the right: it becomes right 2 and its drop goes along.
    expect(await svc.updateSet(l1.id, { side: 'right' })).toMatchObject({ side: 'right', setNumber: 2 });
    expect(await ports.sets.get(drop!.id)).toMatchObject({ side: 'right', setNumber: 2, drop: 1 });
    expect((await queued()).sort()).toEqual([l1.id, drop!.id].sort());
  });
  it('prefills a drop about 20% lighter with the same reps, and the next set from the last main segment', async () => {
    const s = await svc.logSet({ ...base, side: 'both', weight: 72.5, reps: 9 });
    expect(svc.suggestDrop(s)).toEqual({ weight: 57.5, reps: 9 });
    const d1 = await svc.logDrop(s.id, { weight: 57.5, unit: 'kg', reps: 6 });
    expect(svc.suggestDrop(d1!)).toEqual({ weight: 45, reps: 6 });
    // "Add set 2" starts from 72.5 x 9, not from the weight the drop ended on.
    expect(await svc.suggestNext(base.date, base.exercise, 'both', 'kg')).toEqual({ weight: 72.5, reps: 9 });
    // Next week too: the first set of the previous session, whatever was logged after it.
    expect(await svc.suggestNext('2026-01-12', base.exercise, 'both', 'kg')).toEqual({ weight: 72.5, reps: 9 });
  });
});

describe("today's set count", () => {
  const base = { date: '2026-01-12', routineId: 'push', exercise: 'Press plano', unit: 'kg' as const, side: 'both' as const };
  const card = async (date = base.date, routineId = 'push') => {
    const board = await svc.getDashboard(date, routineId, ['Press plano', 'Abs']);
    return { ...board.cards[0], total: board.summary.setsPlanned };
  };

  it('starts from the previous session, follows the choice made today, and forgets it the next time', async () => {
    for (const reps of [8, 8, 7, 6]) await svc.logSet({ ...base, date: '2026-01-05', weight: 80, reps });
    expect(await card()).toMatchObject({ planned: 4, done: 0, complete: false, total: 7 });

    await svc.setPlannedSets(base.date, 'push', 'press  PLANO', 2);
    expect(await card()).toMatchObject({ planned: 2, done: 0, total: 5 });
    await svc.logSet({ ...base, weight: 80, reps: 8 });
    await svc.logSet({ ...base, weight: 80, reps: 8 });
    expect(await card()).toMatchObject({ planned: 2, done: 2, complete: true });
    // A third set after all: the plan follows it instead of reading 3/2.
    await svc.logSet({ ...base, weight: 80, reps: 6 });
    expect(await card()).toMatchObject({ planned: 3, done: 3, complete: true });

    // It is kept with the session (same store as swaps), not with the routine...
    expect((await ports.plans.get(base.date, 'push'))!.planned).toEqual({ 'press plano': 2 });
    expect((await ports.templates.list()).find((r) => r.id === 'push')).toEqual({ id: 'push', title: 'PUSH', exercises: expect.any(Array) });
    // ...so another routine on the same day and the next session start from what was done.
    expect(await card(base.date, 'upper')).toMatchObject({ planned: 4 + 0, done: 3 });
    expect(await card('2026-01-19')).toMatchObject({ planned: 3, done: 0 });
  });
  it('keeps swaps and extras of the session when the count changes, and stays within 1 to 10', async () => {
    await svc.addExtraExercise(base.date, 'push', 'Dips');
    await svc.setPlannedSets(base.date, 'push', 'Press plano', 0);
    await svc.setPlannedSets(base.date, 'push', 'Abs', 12);
    expect(await ports.plans.get(base.date, 'push')).toMatchObject({ added: ['Dips'], planned: { 'press plano': 1, abs: 10 } });
    expect(await card()).toMatchObject({ planned: 1, total: 11 });
  });
});
