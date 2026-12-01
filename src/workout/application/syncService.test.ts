import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeSet } from '../domain/testUtils';
import type { SetEntry } from '../domain/types';
import { openGymDb } from '../infrastructure/db';
import { createIdbPorts } from '../infrastructure/idbRepositories';
import type { Ports, PullResult, SyncConfig, SyncGateway, SyncOp } from './ports';
import { createSyncService, type SyncService } from './syncService';

const CONFIG: SyncConfig = { url: 'https://script.example/exec', token: 'secret' };

/** In-memory stand-in for the Sheet: last-write-wins by updatedAt, cursor = number of writes. */
function createFakeGateway() {
  const remote = new Map<string, SetEntry & { seq: number }>();
  let seq = 0;
  const gateway = {
    pushes: [] as SyncOp[][],
    pulls: [] as (string | undefined)[],
    failNext: null as string | null,
    /** runs while a push request is "in flight" */
    duringPush: null as (() => Promise<void>) | null,
    remote,
    put(set: SetEntry) {
      remote.set(set.id, { ...set, seq: ++seq });
    },
    async push(_config: SyncConfig, ops: SyncOp[]) {
      gateway.pushes.push(ops);
      const hook = gateway.duringPush;
      gateway.duringPush = null;
      if (hook) await hook();
      if (gateway.failNext) {
        const message = gateway.failNext;
        gateway.failNext = null;
        throw new Error(message);
      }
      for (const op of ops) {
        const cur = remote.get(op.op === 'upsert' ? op.set.id : op.id);
        const updatedAt = op.op === 'upsert' ? op.set.updatedAt : op.updatedAt;
        if (cur && cur.updatedAt >= updatedAt) continue;
        if (op.op === 'upsert') remote.set(op.set.id, { ...op.set, seq: ++seq });
        else if (cur) remote.set(op.id, { ...cur, deleted: true, updatedAt, seq: ++seq });
      }
    },
    async pull(_config: SyncConfig, since?: string): Promise<PullResult> {
      gateway.pulls.push(since);
      if (gateway.failNext) {
        const message = gateway.failNext;
        gateway.failNext = null;
        throw new Error(message);
      }
      const after = since ? Number(since) : 0;
      const sets = [...remote.values()].filter((r) => r.seq > after).map(({ seq: _seq, ...set }) => set);
      return { sets, cursor: String(seq) };
    },
    async ping(config: SyncConfig) {
      if (config.token !== CONFIG.token) throw new Error('Wrong token');
    },
  };
  return gateway satisfies SyncGateway;
}

let dbN = 0;
let ports: Ports;
let gateway: ReturnType<typeof createFakeGateway>;
let sync: SyncService;
let clock = 1000;
let online = true;
let timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];

beforeEach(async () => {
  dbN += 1;
  clock = 1000;
  online = true;
  timers = [];
  ports = createIdbPorts(await openGymDb(`sync-test-${dbN}`), () => ++clock);
  gateway = createFakeGateway();
  sync = createSyncService(ports, gateway, {
    now: () => clock,
    isOnline: () => online,
    batchSize: 2,
    schedule: (fn, ms) => {
      const timer = { fn, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  await sync.saveConfig(CONFIG);
});

const liveTimers = () => timers.filter((t) => !t.cancelled);

describe('push', () => {
  it('flushes the outbox in batches and acknowledges only what was confirmed', async () => {
    for (const id of ['a', 'b', 'c']) await ports.sets.save(makeSet({ id, updatedAt: 10 }));
    const status = await sync.syncNow();
    expect(gateway.pushes.map((ops) => ops.length)).toEqual([2, 1]);
    expect([...gateway.remote.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(await ports.outbox.count()).toBe(0);
    expect(status).toMatchObject({ phase: 'idle', pending: 0, lastSyncAt: clock });
    expect(status.lastError).toBeUndefined();
  });

  it('sends deletes as tombstones carrying only id + updatedAt', async () => {
    await ports.sets.save(makeSet({ id: 'a', updatedAt: 10 }));
    await sync.syncNow();
    await ports.sets.softDelete('a', 50);
    await sync.syncNow();
    expect(gateway.pushes.at(-1)).toEqual([{ op: 'delete', id: 'a', updatedAt: 50 }]);
    expect(gateway.remote.get('a')).toMatchObject({ deleted: true, updatedAt: 50 });
    expect(await ports.outbox.count()).toBe(0);
  });

  it('keeps the outbox and reports the error when the push fails, then recovers', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    gateway.failNext = 'boom';
    const failed = await sync.syncNow();
    expect(failed).toMatchObject({ phase: 'error', pending: 1, lastError: 'boom' });
    expect(await ports.outbox.count()).toBe(1);
    expect(gateway.pulls).toEqual([]); // no pull after a failed push
    expect((await ports.syncState.load()).lastError).toBe('boom');
    expect(liveTimers().map((t) => t.ms)).toEqual([15_000]); // retry scheduled

    liveTimers()[0].fn();
    const ok = await sync.syncNow();
    expect(ok).toMatchObject({ phase: 'idle', pending: 0 });
    expect(ok.lastError).toBeUndefined();
    expect(gateway.remote.has('a')).toBe(true);
  });

  it('keeps an entry that was re-queued while its batch was in flight and pushes the newer version', async () => {
    await ports.sets.save(makeSet({ id: 'a', weight: 100, updatedAt: 10 }));
    gateway.duringPush = () => ports.sets.save(makeSet({ id: 'a', weight: 120, updatedAt: 20 }));
    await sync.syncNow();
    expect(gateway.pushes).toHaveLength(2);
    expect(gateway.pushes[0][0]).toMatchObject({ op: 'upsert', set: { weight: 100 } });
    expect(gateway.pushes[1][0]).toMatchObject({ op: 'upsert', set: { weight: 120 } });
    expect(gateway.remote.get('a')!.weight).toBe(120);
    expect(await ports.outbox.count()).toBe(0);
  });
});

describe('pull', () => {
  it('merges remote sets last-write-wins, including tombstones, without echoing them back', async () => {
    await ports.sets.save(makeSet({ id: 'mine', weight: 100, updatedAt: 500 }));
    await ports.sets.save(makeSet({ id: 'gone', date: '2026-01-05', updatedAt: 100 }));
    await sync.syncNow();

    gateway.put(makeSet({ id: 'mine', weight: 90, updatedAt: 400 })); // older than local: ignored
    gateway.put(makeSet({ id: 'gone', date: '2026-01-05', updatedAt: 900, deleted: true })); // remote delete
    gateway.put(makeSet({ id: 'other', weight: 60, updatedAt: 300 })); // new from another device
    const before = sync.getStatus().dataVersion;
    const pushesBefore = gateway.pushes.length;
    await sync.syncNow();

    expect((await ports.sets.get('mine'))!.weight).toBe(100);
    expect((await ports.sets.get('gone'))!.deleted).toBe(true);
    expect(await ports.sets.listByDate('2026-01-05')).not.toContainEqual(expect.objectContaining({ id: 'gone' }));
    expect((await ports.sets.get('other'))!.weight).toBe(60);
    expect(await ports.outbox.count()).toBe(0);
    expect(gateway.pushes.length).toBe(pushesBefore);
    expect(sync.getStatus().dataVersion).toBe(before + 1);
  });

  it('pulls everything the first time and only newer rows afterwards', async () => {
    gateway.put(makeSet({ id: 'r1' }));
    await sync.syncNow();
    gateway.put(makeSet({ id: 'r2' }));
    await sync.syncNow();
    expect(gateway.pulls).toEqual([undefined, '1']);
    expect((await ports.syncState.load()).cursor).toBe('2');
    expect(await ports.sets.listAll()).toHaveLength(2);
  });

  it('does not advance the cursor when the pull fails', async () => {
    gateway.put(makeSet({ id: 'r1' }));
    await sync.syncNow();
    gateway.put(makeSet({ id: 'r2' }));
    gateway.failNext = 'pull down';
    expect((await sync.syncNow()).phase).toBe('error');
    expect((await ports.syncState.load()).cursor).toBe('1');
    await sync.syncNow();
    expect(await ports.sets.get('r2')).toBeDefined();
  });
});

describe('scheduling and configuration', () => {
  it('never runs two syncs at once; a request during a run triggers one follow-up', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    let concurrent: Promise<unknown> | undefined;
    gateway.duringPush = async () => {
      await ports.sets.save(makeSet({ id: 'late' }));
      concurrent = sync.syncNow();
    };
    const first = sync.syncNow();
    expect(sync.syncNow()).toBe(first);
    await first;
    await concurrent;
    expect(gateway.remote.has('late')).toBe(true);
    expect(gateway.pulls).toHaveLength(2); // the initial run plus exactly one follow-up
    expect(await ports.outbox.count()).toBe(0);
  });

  it('debounces local changes into a single scheduled sync', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    await sync.notifyLocalChange();
    await sync.notifyLocalChange();
    expect(sync.getStatus().pending).toBe(1);
    expect(liveTimers()).toHaveLength(1);
    liveTimers()[0].fn();
    await sync.syncNow();
    expect(gateway.remote.has('a')).toBe(true);
  });

  it('does nothing without configuration or while offline, keeping the outbox', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    online = false;
    expect(await sync.syncNow()).toMatchObject({ phase: 'offline', pending: 1 });
    online = true;
    await sync.saveConfig({ url: '', token: '' });
    expect(await sync.syncNow()).toMatchObject({ phase: 'disabled' });
    expect(gateway.pushes).toEqual([]);
    expect(await ports.outbox.count()).toBe(1);
  });

  it('re-queues everything and resets the cursor when the URL changes', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    await ports.sets.save(makeSet({ id: 'b' }));
    await ports.sets.softDelete('b', 5000);
    await sync.syncNow();
    expect(await ports.outbox.count()).toBe(0);

    await sync.saveConfig({ url: 'https://script.example/other/exec', token: 'secret' });
    expect((await ports.syncState.load()).cursor).toBeUndefined();
    expect((await ports.outbox.listPending()).map((e) => [e.id, e.op]).sort()).toEqual([
      ['a', 'upsert'],
      ['b', 'delete'],
    ]);
    // Same URL, new token: nothing is re-queued.
    await sync.syncNow();
    await sync.saveConfig({ url: 'https://script.example/other/exec', token: 'secret' });
    expect(await ports.outbox.count()).toBe(0);
  });

  it('restores persisted status on start and tests the connection without syncing', async () => {
    await sync.syncNow();
    const restarted = createSyncService(ports, gateway, { now: () => clock });
    expect(await restarted.start()).toMatchObject({ phase: 'idle', lastSyncAt: clock });
    expect(await sync.testConnection(CONFIG)).toEqual({ ok: true });
    expect(await sync.testConnection({ ...CONFIG, token: 'nope' })).toEqual({ ok: false, error: 'Wrong token' });
  });
});
