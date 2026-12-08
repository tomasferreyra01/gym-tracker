import { SyncError, UnsyncedDataError, type Ports, type SyncGateway, type SyncIdentity, type SyncOp, type SyncState } from './ports';

export type SyncPhase =
  /** signed out: nothing to sync with; logging keeps working on this device */
  | 'disabled'
  | 'idle'
  | 'syncing'
  /** device reports no connectivity; the `online` event retries */
  | 'offline'
  | 'error';

export interface SyncStatus {
  phase: SyncPhase;
  /** sets waiting in the outbox */
  pending: number;
  lastSyncAt?: number;
  lastError?: string;
  /**
   * The last error cannot be fixed by retrying (session ended, request refused): automatic syncs
   * are paused until the user signs in again or syncs by hand.
   */
  stopped: boolean;
  /** sets the server refused as invalid; they stay on this device only */
  rejectedSets: number;
  /** offending field of one of them, as a hint */
  rejectedReason?: string;
  /** invalid rows found on the server and skipped; 0 when none */
  ignoredRows: number;
  /** bumped whenever sync changed local data, so screens know to reload */
  dataVersion: number;
}

export interface SyncDeps {
  now: () => number;
  isOnline: () => boolean;
  /** setTimeout-like; returns a cancel function */
  schedule: (fn: () => void, ms: number) => () => void;
  batchSize: number;
  debounceMs: number;
  retryBaseMs: number;
  retryMaxMs: number;
}

type SyncPorts = Pick<Ports, 'sets' | 'outbox' | 'syncState'>;

/** Upper bound on push rounds per run; anything left is picked up by the next run. */
const MAX_PUSH_ROUNDS = 50;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Local-first sync: push the outbox, then pull remote changes.
 * - Outbox entries are acknowledged only after the gateway confirmed the batch, so a failure
 *   never loses data: it just stays queued.
 * - Runs never overlap; a request made while one is running triggers exactly one follow-up run.
 * - Sync is on while someone is signed in. The local sets belong to one account (`owner`): the
 *   first sign-in adopts what is already on the device, another account's sign-in wipes it first.
 * - Runs and account changes go through one queue, so a run always works with a single account and
 *   can never write one account's cursor into another's.
 */
export function createSyncService(ports: SyncPorts, gateway: SyncGateway, identity: SyncIdentity, deps: Partial<SyncDeps> = {}) {
  const now = deps.now ?? Date.now;
  const isOnline = deps.isOnline ?? (() => true);
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    });
  const batchSize = deps.batchSize ?? 50;
  const debounceMs = deps.debounceMs ?? 1500;
  const retryBaseMs = deps.retryBaseMs ?? 15_000;
  const retryMaxMs = deps.retryMaxMs ?? 5 * 60_000;

  let status: SyncStatus = { phase: 'disabled', pending: 0, stopped: false, rejectedSets: 0, ignoredRows: 0, dataVersion: 0 };
  const listeners = new Set<() => void>();
  let running: Promise<SyncStatus> | null = null;
  let rerun = false;
  let failures = 0;
  let cancelDebounce: (() => void) | null = null;
  let cancelRetry: (() => void) | null = null;
  /** set by a permanent error; see SyncStatus.stopped */
  let stopped = false;
  /** account changes waiting for the queue; a running sync stops looping to let them in */
  let reconfiguring = 0;
  let queue: Promise<unknown> = Promise.resolve();
  /** how many unsynced sets the user agreed to lose when another account signs in (see allowDiscard) */
  let discardAllowance = 0;

  /** Runs `work` after everything queued before it has finished (successfully or not). */
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work, work);
    queue = result.catch(() => undefined);
    return result;
  }

  function cancelTimers() {
    cancelDebounce?.();
    cancelRetry?.();
    cancelDebounce = cancelRetry = null;
  }

  function setStatus(patch: Partial<SyncStatus>) {
    status = { ...status, ...patch };
    listeners.forEach((l) => l());
  }

  async function patchState(patch: Partial<SyncState>): Promise<SyncState> {
    const next = { ...(await ports.syncState.load()), ...patch };
    await ports.syncState.save(next);
    return next;
  }

  async function nextBatchOps(ids: string[]): Promise<SyncOp[]> {
    const ops: SyncOp[] = [];
    for (const id of ids) {
      // Always send the current stored record: the outbox only says "this id changed".
      const set = await ports.sets.get(id);
      if (!set) continue;
      ops.push(set.deleted ? { op: 'delete', id: set.id, updatedAt: set.updatedAt, set } : { op: 'upsert', set });
    }
    return ops;
  }

  function rejectedStatus(rejected: Record<string, string> | undefined): Pick<SyncStatus, 'rejectedSets' | 'rejectedReason'> {
    const reasons = Object.values(rejected ?? {});
    return { rejectedSets: reasons.length, rejectedReason: reasons[0] };
  }

  async function push(state: SyncState): Promise<void> {
    let rejected = state.rejected ?? {};
    for (let round = 0; round < MAX_PUSH_ROUNDS; round += 1) {
      const batch = (await ports.outbox.listPending()).slice(0, batchSize);
      if (!batch.length) return;
      const ops = await nextBatchOps(batch.map((e) => e.id));
      if (ops.length) {
        const result = await gateway.push(ops); // throws -> nothing acknowledged
        // The remote discarded our change for these because it holds a newer version: take it.
        if (result.current.length && (await ports.sets.applyRemote(result.current)) > 0) {
          setStatus({ dataVersion: status.dataVersion + 1 });
        }
        // Refused as invalid: resending the same record cannot work, so it is acknowledged like
        // the rest and remembered (until a later version of the set is accepted) to tell the user.
        const next = { ...rejected };
        for (const op of ops) delete next[op.set.id];
        for (const r of result.rejected) next[r.id] = r.reason;
        if (Object.keys(next).length || Object.keys(rejected).length) {
          rejected = next;
          await patchState({ rejected });
          setStatus(rejectedStatus(rejected));
        }
      }
      // Entries re-queued while the request was in flight are kept by acknowledge().
      await ports.outbox.acknowledge(batch);
      setStatus({ pending: await ports.outbox.count() });
    }
    // Round cap reached: whatever is still queued (a large import) goes in a follow-up run.
    if (status.pending > 0) rerun = true;
  }

  async function pull(state: SyncState): Promise<void> {
    const result = await gateway.pull(state.cursor);
    const applied = result.sets.length ? await ports.sets.applyRemote(result.sets) : 0;
    // A full pull (no cursor) recounts the invalid rows; an incremental one only sees new ones.
    const ignoredRows = (state.cursor ? (state.ignoredRows ?? 0) : 0) + result.dropped;
    // The cursor moves only after the records are stored locally.
    if ((result.cursor && result.cursor !== state.cursor) || ignoredRows !== (state.ignoredRows ?? 0)) {
      await patchState({ cursor: result.cursor ?? state.cursor, ignoredRows });
    }
    setStatus({ ignoredRows, ...(applied > 0 ? { dataVersion: status.dataVersion + 1 } : {}) });
  }

  function scheduleRetry() {
    cancelRetry?.();
    const delay = Math.min(retryMaxMs, retryBaseMs * 2 ** (failures - 1));
    cancelRetry = schedule(() => {
      cancelRetry = null;
      void autoSync();
    }, delay);
  }

  /**
   * Makes the local sets the signed-in account's. Returns the bookkeeping to sync with.
   * - no owner yet: the device's history is adopted and queued, so it uploads;
   * - same owner: nothing to do;
   * - another owner: their data is wiped first and the next pull starts from scratch, but never
   *   while it holds sets that were not uploaded, unless the user agreed to lose that many.
   */
  async function claimLocalData(state: SyncState, user: { id: string; email: string }): Promise<SyncState> {
    if (state.owner === user.id) {
      if (state.ownerEmail === user.email) return state;
      const renamed = { ...state, ownerEmail: user.email };
      await ports.syncState.save(renamed);
      return renamed;
    }
    if (state.owner === undefined) {
      await ports.syncState.adoptLocalData(user);
    } else {
      try {
        await ports.syncState.replaceOwner(user, discardAllowance);
      } catch (e) {
        if (!(e instanceof UnsyncedDataError)) throw e;
        throw new SyncError(`Este dispositivo tiene series sin sincronizar de ${state.ownerEmail ?? 'otra cuenta'}. Iniciá sesión con esa cuenta para subirlas.`, true);
      }
      discardAllowance = 0;
      setStatus({ dataVersion: status.dataVersion + 1 });
    }
    failures = 0;
    setStatus({ lastSyncAt: undefined, lastError: undefined, ignoredRows: 0, rejectedSets: 0, rejectedReason: undefined });
    return ports.syncState.load();
  }

  /** One push+pull attempt. Never throws; the outcome lands in `status`. Returns true to allow a follow-up run. */
  async function runOnce(): Promise<boolean> {
    try {
      const user = await identity.user();
      if (!user) {
        setStatus({ phase: 'disabled', pending: await ports.outbox.count(), lastError: undefined, stopped: false });
        // True: a sign-in that asked for a sync while this run was reading "signed out" gets its run.
        return true;
      }
      const state = await claimLocalData(await ports.syncState.load(), user);
      const pending = await ports.outbox.count();
      if (!isOnline()) {
        setStatus({ phase: 'offline', pending });
        return false;
      }
      setStatus({ phase: 'syncing', pending, stopped: false });
      await push(state);
      await pull(state);
      failures = 0;
      const lastSyncAt = now();
      await patchState({ lastSyncAt, lastError: undefined });
      setStatus({ phase: 'idle', pending: await ports.outbox.count(), lastSyncAt, lastError: undefined });
      return true;
    } catch (e) {
      failures += 1;
      const lastError = messageOf(e);
      // Retrying a request that cannot succeed (session ended) only hammers the endpoint.
      stopped = e instanceof SyncError && e.permanent;
      await patchState({ lastError }).catch(() => undefined);
      const pending = await ports.outbox.count().catch(() => status.pending);
      setStatus({ phase: 'error', pending, lastError, stopped });
      if (!stopped) scheduleRetry();
      return false;
    }
  }

  /**
   * Sync now, as an explicit attempt (app start, "Sync now", sign-in): it also lifts the
   * pause left by a permanent error.
   */
  function syncNow(): Promise<SyncStatus> {
    stopped = false;
    if (running) {
      rerun = true;
      return running;
    }
    cancelTimers();
    const run = exclusive(async () => {
      let again: boolean;
      do {
        rerun = false;
        again = (await runOnce()) && rerun && reconfiguring === 0;
      } while (again);
      return status;
    }).finally(() => {
      if (running === run) running = null;
    });
    running = run;
    return run;
  }

  /** Sync triggered by the environment (timer, back online, app in foreground): a no-op while paused. */
  function autoSync(): Promise<SyncStatus> {
    return stopped ? Promise.resolve(status) : syncNow();
  }

  /** Debounced sync, used after local writes so a burst of sets becomes one request. */
  function requestSync() {
    cancelDebounce?.();
    if (stopped) return;
    cancelDebounce = schedule(() => {
      cancelDebounce = null;
      void autoSync();
    }, debounceMs);
  }

  return {
    getStatus: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Load persisted status and run a first sync (app start). */
    async start(): Promise<SyncStatus> {
      const state = await ports.syncState.load();
      const signedIn = await identity.user().then(Boolean, () => true); // unknown (offline refresh): the run below decides
      setStatus({
        phase: signedIn ? 'idle' : 'disabled',
        pending: await ports.outbox.count(),
        lastSyncAt: state.lastSyncAt,
        lastError: state.lastError,
        ignoredRows: state.ignoredRows ?? 0,
        ...rejectedStatus(state.rejected),
      });
      return syncNow();
    },
    /** Cancel timers (app teardown). */
    stop: cancelTimers,

    syncNow,
    autoSync,
    requestSync,
    /** Call after a local save/delete: refreshes the pending count and schedules a sync. */
    async notifyLocalChange() {
      setStatus({ pending: await ports.outbox.count() });
      requestSync();
    },

    /** Sets that exist only on this device (outbox plus refused by the server) and whose they are. */
    async unsynced(): Promise<{ count: number; ownerEmail?: string }> {
      const state = await ports.syncState.load();
      return { count: (await ports.outbox.count()) + Object.keys(state.rejected ?? {}).length, ownerEmail: state.ownerEmail };
    },
    /**
     * The user agreed to lose up to `count` unsynced sets if the next sign-in is another account.
     * Without it such a sign-in is refused and the sets are kept. 0 withdraws the agreement.
     */
    allowDiscard(count: number) {
      discardAllowance = count;
    },
    /**
     * Sign-out: the account's data leaves this device (sets, outbox, plans, bookkeeping) and sync goes
     * back to 'disabled'. Call it after the session ended, so no run can refill what is cleared here.
     * Waits for a sync in progress and runs before any sync requested after this call.
     */
    detachAccount(allowedUnsynced = 0): Promise<void> {
      reconfiguring += 1;
      cancelTimers();
      return exclusive(async () => {
        try {
          try {
            await ports.syncState.clearAccountData(allowedUnsynced);
          } catch (e) {
            // More unsynced sets than the user confirmed (logged since): keep them all.
            if (e instanceof UnsyncedDataError) {
              setStatus({ phase: 'disabled', pending: await ports.outbox.count(), stopped: false });
              throw new SyncError(
                `${e.count === 1 ? 'Se conservó 1 serie sin sincronizar' : `Se conservaron ${e.count} series sin sincronizar`} en este dispositivo, más de las que confirmaste. Iniciá sesión con la misma cuenta para subirlas.`,
                true,
              );
            }
            throw e;
          }
          failures = 0;
          stopped = false;
          setStatus({
            phase: 'disabled',
            pending: 0,
            lastSyncAt: undefined,
            lastError: undefined,
            stopped: false,
            rejectedSets: 0,
            rejectedReason: undefined,
            ignoredRows: 0,
            dataVersion: status.dataVersion + 1,
          });
        } finally {
          reconfiguring -= 1;
        }
      });
    },
  };
}

export type SyncService = ReturnType<typeof createSyncService>;
