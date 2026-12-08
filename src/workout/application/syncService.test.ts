import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeSet } from '../domain/testUtils';
import type { SetEntry } from '../domain/types';
import { openGymDb } from '../infrastructure/db';
import { createIdbPorts } from '../infrastructure/idbRepositories';
import { SyncError, type Ports, type PullResult, type RejectedChange, type SyncGateway, type SyncOp } from './ports';
import { createSyncService, type SyncService } from './syncService';

/**
 * In-memory stand-in for the account's remote store: last-write-wins by updatedAt, cursor = number of writes. Like
 * the real script, a push answers with the stored version of every set it refused as stale.
 */
function createFakeGateway() {
  const remote = new Map<string, SetEntry & { seq: number }>();
  let seq = 0;
  const gateway = {
    pushes: [] as SyncOp[][],
    pulls: [] as (string | undefined)[],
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
    async push(ops: SyncOp[]) {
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
    async pull(since?: string): Promise<PullResult> {
      gateway.pulls.push(since);
      gateway.throwIfFailing();
      const after = since ? Number(since) : 0;
      const sets = [...remote.values()].filter((r) => r.seq > after).map(({ seq: _seq, ...set }) => set);
      const dropped = gateway.dropNext;
      gateway.dropNext = 0;
      return { sets, cursor: String(seq), dropped };
    },
    async ping() {},
  };
  return gateway satisfies SyncGateway;
}

let dbN = 0;
let ports: Ports;
let gateway: ReturnType<typeof createFakeGateway>;
let sync: SyncService;
let clock = 1000;
let online = true;
/** the signed-in user; undefined = signed out */
let userId: string | undefined;
/** lets a test hold `identity.user()` while it is "reading the session" */
let identityGate: Promise<void> | null = null;
const emailOf = (id: string) => `${id}@example.com`;
const identity = {
  user: async () => {
    const id = userId;
    await identityGate;
    return id ? { id, email: emailOf(id) } : undefined;
  },
};
let timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];

beforeEach(async () => {
  dbN += 1;
  clock = 1000;
  online = true;
  userId = 'u1';
  timers = [];
  ports = createIdbPorts(await openGymDb(`sync-test-${dbN}`));
  gateway = createFakeGateway();
  sync = createSyncService(ports, gateway, identity, {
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
  // This device's data already belongs to u1 (a first sign-in claimed it earlier).
  await ports.syncState.save({ owner: 'u1' });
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

  it('keeps pushing in follow-up runs when the outbox outgrows one run (large import)', async () => {
    // batchSize 2 and 50 rounds per run: 130 sets need three runs.
    await ports.sets.importRecords(Array.from({ length: 130 }, (_, i) => makeSet({ id: `s${i}`, updatedAt: 10 })));
    const status = await sync.syncNow();
    expect(gateway.remote.size).toBe(130);
    expect(await ports.outbox.count()).toBe(0);
    expect(status).toMatchObject({ phase: 'idle', pending: 0 });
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
    expect((await createSyncService(ports, gateway, identity).start()).rejectedSets).toBe(1);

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

  it('reports rows the server returned but that are not valid sets, and recounts them on a full pull', async () => {
    gateway.dropNext = 2;
    expect((await sync.syncNow()).ignoredRows).toBe(2);
    gateway.dropNext = 1;
    expect((await sync.syncNow()).ignoredRows).toBe(3);
    expect((await ports.syncState.load()).ignoredRows).toBe(3);
    expect((await createSyncService(ports, gateway, identity).start()).ignoredRows).toBe(3);
    userId = 'u2';
    await sync.syncNow();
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

describe('scheduling', () => {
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

  it('does nothing while signed out or offline, keeping the outbox', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    online = false;
    expect(await sync.syncNow()).toMatchObject({ phase: 'offline', pending: 1 });
    online = true;
    userId = undefined;
    expect(await sync.syncNow()).toMatchObject({ phase: 'disabled', pending: 1, stopped: false });
    expect(gateway.pushes).toEqual([]);
    expect(gateway.pulls).toEqual([]);
    expect(await ports.outbox.count()).toBe(1);
  });

  it('is disabled on start while signed out and idle once signed in', async () => {
    userId = undefined;
    expect(await createSyncService(ports, gateway, identity).start()).toMatchObject({ phase: 'disabled' });
    userId = 'u1';
    expect(await createSyncService(ports, gateway, identity).start()).toMatchObject({ phase: 'idle' });
  });

  it('stops retrying after a permanent error until the user acts, and keeps retrying transient ones', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    gateway.failNext = new SyncError('Sign in again to keep syncing', true);
    expect(await sync.syncNow()).toMatchObject({ phase: 'error', stopped: true, lastError: 'Sign in again to keep syncing', pending: 1 });
    expect(liveTimers()).toEqual([]); // no retry timer

    // Automatic triggers (new set, back online, app in foreground) do not hit the server either.
    await ports.sets.save(makeSet({ id: 'b' }));
    await sync.notifyLocalChange();
    await sync.autoSync();
    expect(liveTimers()).toEqual([]);
    expect(gateway.pushes).toHaveLength(1);
    expect(sync.getStatus()).toMatchObject({ phase: 'error', stopped: true, pending: 2 });

    // Signing in again (or tapping "Sync now") lifts the pause.
    expect(await sync.syncNow()).toMatchObject({ phase: 'idle', stopped: false, pending: 0 });

    gateway.failNext = new SyncError('Sync timed out');
    expect(await sync.syncNow()).toMatchObject({ phase: 'error', stopped: false });
    expect(liveTimers().map((t) => t.ms)).toEqual([15_000]);
  });

  it('restores persisted status on start', async () => {
    await sync.syncNow();
    const restarted = createSyncService(ports, gateway, identity, { now: () => clock });
    expect(await restarted.start()).toMatchObject({ phase: 'idle', lastSyncAt: clock });
  });
});

describe('account ownership', () => {
  const ids = async () => (await ports.sets.listAll(true)).map((x) => x.id).sort();

  beforeEach(async () => {
    await ports.syncState.save({}); // a device that was never signed in
  });

  it('adopts the history already on the device at the first sign-in and uploads all of it', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    await ports.sets.save(makeSet({ id: 'b' }));
    await ports.sets.softDelete('b', 5000);
    await ports.outbox.acknowledge(await ports.outbox.listPending()); // nothing queued: it was synced to the old Sheet
    expect(await ports.outbox.count()).toBe(0);

    const status = await sync.syncNow();
    expect(status).toMatchObject({ phase: 'idle', pending: 0 });
    expect([...gateway.remote.keys()].sort()).toEqual(['a', 'b']);
    expect(gateway.remote.get('b')).toMatchObject({ deleted: true });
    expect(gateway.pulls).toEqual([undefined]);
    expect(await ports.syncState.load()).toMatchObject({ owner: 'u1', ownerEmail: 'u1@example.com' });
  });

  it('adopts a legacy Sheet configuration without keeping its URL, token or cursor', async () => {
    await ports.syncState.save({ url: 'https://script.google.com/macros/s/old/exec', token: 'secret', cursor: '9' } as never);
    await ports.sets.save(makeSet({ id: 'a' }));
    await sync.syncNow();
    const state = await ports.syncState.load();
    expect(state).not.toHaveProperty('url');
    expect(state).not.toHaveProperty('token');
    expect(gateway.pulls).toEqual([undefined]); // the Sheet's cursor means nothing here
  });

  it('keeps everything when the same account signs in again', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    await sync.syncNow();
    userId = undefined;
    await sync.syncNow(); // session lost (expired): data is kept
    await ports.sets.save(makeSet({ id: 'offline-work' }));
    userId = 'u1';
    await sync.syncNow();
    expect(await ids()).toEqual(['a', 'offline-work']);
    expect(gateway.remote.has('offline-work')).toBe(true);
    expect(gateway.pulls.at(-1)).toBe('1'); // incremental, not a fresh start
  });

  it('wipes the previous account before another one signs in, and never uploads it to the new account', async () => {
    await ports.sets.save(makeSet({ id: 'mine' }));
    await ports.plans.save({ date: '2026-01-05', routineId: 'push', exercises: [] } as never);
    await sync.syncNow();
    await ports.templates.save({ id: 'custom', title: 'CUSTOM', exercises: ['X'] });
    await ports.prefs.save({ key: 'bench press' } as never);

    // u2's account: empty except for one set of theirs.
    gateway.remote.clear();
    gateway.put(makeSet({ id: 'theirs', updatedAt: 50 }));
    gateway.pushes.length = 0;
    gateway.pulls.length = 0;
    userId = 'u2';
    const status = await sync.syncNow();

    expect(await ids()).toEqual(['theirs']);
    expect(gateway.pushes).toEqual([]);
    expect(gateway.pulls).toEqual([undefined]); // full pull
    expect(await ports.outbox.count()).toBe(0);
    expect(await ports.plans.get('2026-01-05', 'push')).toBeUndefined();
    expect(status.dataVersion).toBeGreaterThan(0);
    expect(await ports.syncState.load()).toMatchObject({ owner: 'u2', cursor: '2' });
    // Device settings are not the account's.
    expect((await ports.templates.list()).map((r) => r.id)).toContain('custom');
    expect(await ports.prefs.get('bench press')).toBeDefined();
  });

  it("does not carry the previous account's status over", async () => {
    gateway.dropNext = 2;
    await ports.sets.save(makeSet({ id: 'a' }));
    gateway.rejectNext = [{ id: 'a', reason: 'weight' }];
    await sync.syncNow();
    expect(sync.getStatus()).toMatchObject({ ignoredRows: 2, rejectedSets: 1 });
    gateway.remote.clear();
    userId = 'u2';
    sync.allowDiscard(1); // the refused set is unsynced data: the user agreed to lose it
    const status = await sync.syncNow();
    expect(status).toMatchObject({ ignoredRows: 0, rejectedSets: 0, phase: 'idle' });
    expect((await ports.syncState.load()).rejected).toBeUndefined();
  });

  it('on sign-out wipes sets, outbox, plans and bookkeeping, and goes back to disabled', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    await sync.syncNow();
    await ports.sets.save(makeSet({ id: 'unsynced' }));
    await ports.templates.save({ id: 'custom', title: 'CUSTOM', exercises: ['X'] });
    userId = undefined;
    const before = sync.getStatus().dataVersion;

    await sync.detachAccount(1); // the user confirmed losing the one unsynced set

    expect(await ports.sets.listAll(true)).toEqual([]);
    expect(await ports.outbox.count()).toBe(0);
    expect(await ports.syncState.load()).toEqual({});
    expect(sync.getStatus()).toMatchObject({ phase: 'disabled', pending: 0, lastSyncAt: undefined, stopped: false });
    expect(sync.getStatus().dataVersion).toBeGreaterThan(before);
    expect((await ports.templates.list()).map((r) => r.id)).toContain('custom');
  });

  it('lets the next person claim the device after a sign-out (no owner is left behind)', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    await sync.syncNow();
    userId = undefined;
    await sync.detachAccount();

    await ports.sets.save(makeSet({ id: 'logged-while-signed-out' })); // local-first: logging still works
    gateway.remote.clear();
    userId = 'u2';
    await sync.syncNow();
    expect(await ids()).toEqual(['logged-while-signed-out']);
    expect([...gateway.remote.keys()]).toEqual(['logged-while-signed-out']);
  });

  it('lets a sync that is already running finish before the sign-out wipe, and nothing refills it afterwards', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    gateway.duringPush = async () => {
      userId = undefined; // the session ends while the request is in flight
    };
    const running = sync.syncNow();
    const detaching = sync.detachAccount();
    await Promise.all([running, detaching]);
    await sync.syncNow(); // a later trigger finds nobody signed in
    expect(await ports.sets.listAll(true)).toEqual([]);
    expect(sync.getStatus().phase).toBe('disabled');
  });

  describe('unsynced sets are never wiped silently', () => {
    /** u1's session expired, they logged offline, then someone else signs in. */
    async function expiredThenOtherAccount() {
      await ports.sets.save(makeSet({ id: 'synced' }));
      await sync.syncNow();
      userId = undefined;
      await ports.sets.save(makeSet({ id: 'offline-1' }));
      await ports.sets.save(makeSet({ id: 'offline-2' }));
      userId = 'u2';
      gateway.remote.clear();
      gateway.pushes.length = 0;
    }

    it('refuses to replace the owner while sets are waiting to upload, and keeps everything', async () => {
      await expiredThenOtherAccount();
      const status = await sync.syncNow();
      expect(status).toMatchObject({
        phase: 'error',
        stopped: true,
        pending: 2,
        lastError: 'Este dispositivo tiene series sin sincronizar de u1@example.com. Iniciá sesión con esa cuenta para subirlas.',
      });
      expect(await ids()).toEqual(['offline-1', 'offline-2', 'synced']);
      expect(await ports.syncState.load()).toMatchObject({ owner: 'u1', ownerEmail: 'u1@example.com' });
      expect(gateway.pushes).toEqual([]); // and nothing of u1's reaches u2's account
    });

    it('also counts sets the server refused, which are not in the outbox any more', async () => {
      await ports.sets.save(makeSet({ id: 'bad' }));
      gateway.rejectNext = [{ id: 'bad', reason: 'weight' }];
      await sync.syncNow();
      expect(await ports.outbox.count()).toBe(0);
      userId = 'u2';
      expect(await sync.syncNow()).toMatchObject({ phase: 'error', stopped: true });
      expect(await ids()).toEqual(['bad']);
    });

    it('wipes once the user agreed to lose that many, and the agreement is used up', async () => {
      await expiredThenOtherAccount();
      sync.allowDiscard(2);
      expect(await sync.syncNow()).toMatchObject({ phase: 'idle', pending: 0 });
      expect(await ids()).toEqual([]);
      expect(await ports.syncState.load()).toMatchObject({ owner: 'u2', ownerEmail: 'u2@example.com' });
    });

    it('refuses when more sets piled up than the user agreed to lose', async () => {
      await expiredThenOtherAccount();
      sync.allowDiscard(1);
      expect(await sync.syncNow()).toMatchObject({ phase: 'error', stopped: true });
      expect(await ids()).toEqual(['offline-1', 'offline-2', 'synced']);
    });

    it('lets the original account sign back in and upload them', async () => {
      await expiredThenOtherAccount();
      await sync.syncNow(); // refused for u2
      userId = 'u1';
      expect(await sync.syncNow()).toMatchObject({ phase: 'idle', pending: 0 });
      expect([...gateway.remote.keys()].sort()).toEqual(['offline-1', 'offline-2']);
    });

    it('reports what is unsynced and whose it is', async () => {
      await sync.syncNow();
      await ports.sets.save(makeSet({ id: 'a' }));
      await ports.syncState.save({ ...(await ports.syncState.load()), rejected: { x: 'weight' } });
      expect(await sync.unsynced()).toEqual({ count: 2, ownerEmail: 'u1@example.com' });
    });

    it('refuses the sign-out wipe without a confirmation covering every unsynced set, and keeps the data', async () => {
      await sync.syncNow();
      await ports.sets.save(makeSet({ id: 'a' }));
      await ports.sets.save(makeSet({ id: 'b' }));
      userId = undefined;
      await expect(sync.detachAccount()).rejects.toMatchObject({ permanent: true, message: expect.stringContaining('Se conservaron 2 series sin sincronizar') });
      await expect(sync.detachAccount(1)).rejects.toBeInstanceOf(SyncError); // 1 confirmed, 2 now: a set was logged since
      expect(await ids()).toEqual(['a', 'b']);
      expect(await ports.outbox.count()).toBe(2);
      expect(sync.getStatus()).toMatchObject({ phase: 'disabled', pending: 2 });
      await sync.detachAccount(2);
      expect(await ids()).toEqual([]);
    });
  });

  it('still syncs after a sign-in that happened while the running sync was reading "signed out"', async () => {
    await ports.sets.save(makeSet({ id: 'a' }));
    userId = undefined;
    let release!: () => void;
    identityGate = new Promise<void>((resolve) => (release = resolve));
    const running = sync.syncNow(); // reads the session: signed out
    await Promise.resolve();
    userId = 'u1'; // the person signs in...
    expect(sync.syncNow()).toBe(running); // ...and asks for a sync while that run is still going
    identityGate = null;
    release();
    await running;
    expect(gateway.remote.has('a')).toBe(true);
    expect(sync.getStatus().phase).toBe('idle');
  });
});

