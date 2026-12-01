import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeSet } from '../domain/testUtils';
import type { SetEntry } from '../domain/types';
import { openGymDb } from '../infrastructure/db';
import { createIdbPorts } from '../infrastructure/idbRepositories';
import { SyncError, type Ports, type PullResult, type RejectedChange, type SyncConfig, type SyncGateway, type SyncOp } from './ports';
import { createSyncService, type SyncService } from './syncService';

const CONFIG: SyncConfig = { url: 'https://script.google.com/macros/s/one/exec', token: 'secret' };

/**
 * In-memory stand-in for the Sheet: last-write-wins by updatedAt, cursor = number of writes. Like
 * the real script, a push answers with the stored version of every set it refused as stale.
 */
function createFakeGateway() {
  const remote = new Map<string, SetEntry & { seq: number }>();
  let seq = 0;
  const gateway = {
    pushes: [] as SyncOp[][],
    pulls: [] as (string | undefined)[],
    /** URL each request was sent to, in order */
    urls: [] as string[],
    failNext: null as string | Error | null,
    /** ids the next push refuses as invalid */
    rejectNext: [] as RejectedChange[],
    /** invalid rows the next pull reports as dropped */
    dropNext: 0,
    /** runs while a push request is "in flight" */
    duringPush: null as (() => Promise<void>) | null,
    remote,
    throwIfFailing() {
      const failure = gateway.failNext;
      gateway.failNext = null;
      if (failure) throw typeof failure === 'string' ? new Error(failure) : failure;
    },
    put(set: SetEntry) {
      remote.set(set.id, { ...set, seq: ++seq });
    },
    async push(config: SyncConfig, ops: SyncOp[]) {
      gateway.urls.push(config.url);
      gateway.pushes.push(ops);
      const hook = gateway.duringPush;
      gateway.duringPush = null;
      if (hook) await hook();
      gateway.throwIfFailing();
      const rejected = gateway.rejectNext;
      gateway.rejectNext = [];
      const current: SetEntry[] = [];
      for (const op of ops) {
        if (rejected.some((r) => r.id === op.set.id)) continue;
        const cur = remote.get(op.set.id);
        const updatedAt = op.op === 'upsert' ? op.set.updatedAt : op.updatedAt;
        if (cur && cur.updatedAt >= updatedAt) {
          const { seq: _seq, ...stored } = cur;
          if (cur.updatedAt > updatedAt) current.push(stored);
          continue;
        }
        remote.set(op.set.id, { ...(cur ?? op.set), ...(op.op === 'upsert' ? op.set : { deleted: true, updatedAt }), seq: ++seq });
      }
      return { current, rejected };
    },
    async pull(config: SyncConfig, since?: string): Promise<PullResult> {
      gateway.urls.push(config.url);
      gateway.pulls.push(since);
      gateway.throwIfFailing();
      const after = since ? Number(since) : 0;
      const sets = [...remote.values()].filter((r) => r.seq > after).map(({ seq: _seq, ...set }) => set);
      const dropped = gateway.dropNext;
      gateway.dropNext = 0;
      return { sets, cursor: String(seq), dropped };
    },
    async ping(config: SyncConfig) {
      if (config.token !== CONFIG.token) throw new SyncError('Wrong token', true);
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
  ports = createIdbPorts(await openGymDb(`sync-test-${dbN}`));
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

  it('sends deletes as tombstones that carry the full record', async () => {
    const set = makeSet({ id: 'a', updatedAt: 10 });
    await ports.sets.save(set);
    await sync.syncNow();
    await ports.sets.softDelete('a', 50);
    await sync.syncNow();
    expect(gateway.pushes.at(-1)).toEqual([{ op: 'delete', id: 'a', updatedAt: 50, set: { ...set, deleted: true, updatedAt: 50 } }]);
    expect(gateway.remote.get('a')).toMatchObject({ deleted: true, updatedAt: 50 });
    expect(await ports.outbox.count()).toBe(0);
  });

  it('adopts the remote version when the remote refused a change as stale, so both sides converge', async () => {
    // Another device (clock ahead) already wrote a newer version this device has not pulled yet.
    await ports.sets.save(makeSet({ id: 'a', weight: 100, updatedAt: 10 }));
    gateway.put(makeSet({ id: 'a', weight: 140, updatedAt: 9000 }));
    gateway.put(makeSet({ id: 'b', updatedAt: 9000, deleted: true }));
    await ports.sets.save(makeSet({ id: 'b', weight: 50, updatedAt: 20 }));
    const before = sync.getStatus().dataVersion;
    gateway.failNext = null;
    // Make the pull a no-op so only the push response can explain the outcome.
    const pull = gateway.pull;
    gateway.pull = async () => ({ sets: [], dropped: 0 });
    await sync.syncNow();
    gateway.pull = pull;

    expect((await ports.sets.get('a'))!.weight).toBe(140);
    expect((await ports.sets.get('b'))!.deleted).toBe(true);
    expect(await ports.outbox.count()).toBe(0);
    expect(sync.getStatus().dataVersion).toBeGreaterThan(before);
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

  it('acknowledges sets the remote refused as invalid and tells the user until a later version is accepted', async () => {
    await ports.sets.save(makeSet({ id: 'bad' }));
    await ports.sets.save(makeSet({ id: 'good' }));
    gateway.rejectNext = [{ id: 'bad', reason: 'weight' }];
    const status = await sync.syncNow();
    expect(status).toMatchObject({ phase: 'idle', pending: 0, rejectedSets: 1, rejectedReason: 'weight' });
    expect(gateway.remote.has('bad')).toBe(false);
    expect(gateway.pushes).toHaveLength(1); // not resent in a loop
    expect((await ports.syncState.load()).rejected).toEqual({ bad: 'weight' });
    expect((await createSyncService(ports, gateway).start()).rejectedSets).toBe(1);

    await ports.sets.save(makeSet({ id: 'bad', weight: 50, updatedAt: 99 })); // the user fixed it
    expect(await sync.syncNow()).toMatchObject({ rejectedSets: 0, rejectedReason: undefined });
    expect(gateway.remote.get('bad')!.weight).toBe(50);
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

  it('reports rows the Sheet returned but that are not valid sets, and recounts them on a full pull', async () => {
    gateway.dropNext = 2;
    expect((await sync.syncNow()).ignoredRows).toBe(2);
    gateway.dropNext = 1;
    expect((await sync.syncNow()).ignoredRows).toBe(3);
    expect((await ports.syncState.load()).ignoredRows).toBe(3);
    expect((await createSyncService(ports, gateway).start()).ignoredRows).toBe(3);
    await sync.saveConfig({ url: 'https://script.google.com/macros/s/other/exec', token: 'secret' });
    expect(sync.getStatus().ignoredRows).toBe(0);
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

    await sync.saveConfig({ url: 'https://script.google.com/macros/s/other/exec', token: 'secret' });
    expect((await ports.syncState.load()).cursor).toBeUndefined();
    expect((await ports.outbox.listPending()).map((e) => e.id).sort()).toEqual(['a', 'b']);
    expect(await ports.syncState.load()).toEqual({ url: 'https://script.google.com/macros/s/other/exec', token: 'secret' });
    // Same URL, new token: nothing is re-queued.
    await sync.syncNow();
    await sync.saveConfig({ url: 'https://script.google.com/macros/s/other/exec', token: 'secret' });
    expect(await ports.outbox.count()).toBe(0);
  });

  it('never lets a sync that races saveConfig leak the old URL or cursor into the new configuration', async () => {
    const OTHER = 'https://script.google.com/macros/s/other/exec';
    await ports.sets.save(makeSet({ id: 'a' }));
    gateway.put(makeSet({ id: 'r1' }));
    await sync.syncNow();
    expect((await ports.syncState.load()).cursor).toBe('2');
    gateway.urls.length = 0;

    // The user saves a new URL and a timer/focus sync fires in the same tick.
    const saving = sync.saveConfig({ url: OTHER, token: 'secret' });
    const racing = sync.syncNow();
    await Promise.all([saving, racing]);
    await sync.syncNow();

    expect(gateway.urls.every((u) => u === OTHER)).toBe(true);
    expect((await ports.syncState.load()).url).toBe(OTHER);
    // The new Sheet received the full history: both local sets were pushed to it, pulled from scratch.
    expect(gateway.pushes.flat().map((op) => (op.op === 'upsert' ? op.set.id : op.id)).sort()).toEqual(['a', 'a', 'r1']);
    expect(gateway.pulls.at(-2)).toBeUndefined();
  });

  it('stops retrying after a permanent error until the user acts, and keeps retrying transient ones', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    gateway.failNext = new SyncError('Wrong token', true);
    expect(await sync.syncNow()).toMatchObject({ phase: 'error', stopped: true, lastError: 'Wrong token', pending: 1 });
    expect(liveTimers()).toEqual([]); // no retry timer

    // Automatic triggers (new set, back online, app in foreground) do not hit the server either.
    await ports.sets.save(makeSet({ id: 'b' }));
    await sync.notifyLocalChange();
    await sync.autoSync();
    expect(liveTimers()).toEqual([]);
    expect(gateway.pushes).toHaveLength(1);
    expect(sync.getStatus()).toMatchObject({ phase: 'error', stopped: true, pending: 2 });

    // Saving the settings again (or tapping "Sync now") lifts the pause.
    await sync.saveConfig(CONFIG);
    expect(sync.getStatus()).toMatchObject({ phase: 'idle', stopped: false });
    expect(await sync.autoSync()).toMatchObject({ phase: 'idle', pending: 0 });

    gateway.failNext = new SyncError('Sync timed out');
    expect(await sync.syncNow()).toMatchObject({ phase: 'error', stopped: false });
    expect(liveTimers().map((t) => t.ms)).toEqual([15_000]);
  });

  it('refuses to store a sync URL outside script.google.com', async () => {
    await expect(sync.saveConfig({ url: 'https://evil.example/exec', token: 'secret' })).rejects.toThrow('must be on https://script.google.com/');
    await expect(sync.saveConfig({ url: 'http://script.google.com/macros/s/x/exec', token: 'secret' })).rejects.toThrow('https://');
    expect((await ports.syncState.load()).url).toBe(CONFIG.url);
    expect(await sync.testConnection({ url: 'https://evil.example/exec', token: 'secret' })).toEqual({ ok: true }); // fake gateway: the real one refuses, see its tests
  });

  it('restores persisted status on start and tests the connection without syncing', async () => {
    await sync.syncNow();
    const restarted = createSyncService(ports, gateway, { now: () => clock });
    expect(await restarted.start()).toMatchObject({ phase: 'idle', lastSyncAt: clock });
    expect(await sync.testConnection(CONFIG)).toEqual({ ok: true });
    expect(await sync.testConnection({ ...CONFIG, token: 'nope' })).toEqual({ ok: false, error: 'Wrong token' });
  });
});
