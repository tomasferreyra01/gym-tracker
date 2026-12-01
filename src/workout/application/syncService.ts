import { SyncError, type Ports, type SyncConfig, type SyncGateway, type SyncOp, type SyncState } from './ports';
import { syncUrlProblem } from './syncUrl';

export type SyncPhase =
  /** no URL/token configured yet */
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
   * The last error cannot be fixed by retrying (wrong token, unusable URL, outdated script):
   * automatic syncs are paused until the settings are saved again or the user syncs by hand.
   */
  stopped: boolean;
  /** sets the Sheet refused as invalid; they stay on this device only */
  rejectedSets: number;
  /** offending field of one of them, as a hint */
  rejectedReason?: string;
  /** invalid rows found in the Sheet and skipped (hand-edited rows); 0 when none */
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

const isConfigured = (c: SyncConfig) => c.url.trim() !== '' && c.token.trim() !== '';
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Local-first sync: push the outbox, then pull remote changes.
 * - Outbox entries are acknowledged only after the gateway confirmed the batch, so a failure
 *   never loses data: it just stays queued.
 * - Runs never overlap; a request made while one is running triggers exactly one follow-up run.
 * - Runs and configuration changes go through one queue, so a run always works with a single
 *   consistent configuration and can never write the old remote's cursor into a new one.
 */
export function createSyncService(ports: SyncPorts, gateway: SyncGateway, deps: Partial<SyncDeps> = {}) {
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
  /** configuration changes waiting for the queue; a running sync stops looping to let them in */
  let reconfiguring = 0;
  let queue: Promise<unknown> = Promise.resolve();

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

  async function push(config: SyncState): Promise<void> {
    let rejected = config.rejected ?? {};
    for (let round = 0; round < MAX_PUSH_ROUNDS; round += 1) {
      const batch = (await ports.outbox.listPending()).slice(0, batchSize);
      if (!batch.length) return;
      const ops = await nextBatchOps(batch.map((e) => e.id));
      if (ops.length) {
        const result = await gateway.push(config, ops); // throws -> nothing acknowledged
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
  }

  async function pull(state: SyncState): Promise<void> {
    const result = await gateway.pull(state, state.cursor);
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

  /** One push+pull attempt. Never throws; the outcome lands in `status`. Returns true to allow a follow-up run. */
  async function runOnce(): Promise<boolean> {
    try {
      const state = await ports.syncState.load();
      const pending = await ports.outbox.count();
      if (!isConfigured(state)) {
        setStatus({ phase: 'disabled', pending, lastError: undefined });
        return false;
      }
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
      // Retrying a request that cannot succeed only hammers the endpoint with a bad token.
      stopped = e instanceof SyncError && e.permanent;
      await patchState({ lastError }).catch(() => undefined);
      const pending = await ports.outbox.count().catch(() => status.pending);
      setStatus({ phase: 'error', pending, lastError, stopped });
      if (!stopped) scheduleRetry();
      return false;
    }
  }

  /**
   * Sync now, as an explicit attempt (app start, "Sync now", settings saved): it also lifts the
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
      setStatus({
        phase: isConfigured(state) ? 'idle' : 'disabled',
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

    async getConfig(): Promise<SyncConfig> {
      const { url, token } = await ports.syncState.load();
      return { url, token };
    },
    /**
     * Store URL + token. Pointing at a different URL means a different Sheet: the pull cursor is
     * reset and every local set is queued again so the new Sheet receives the full history.
     * Waits for a sync in progress and runs before any sync requested after this call.
     */
    saveConfig(config: SyncConfig): Promise<void> {
      const next: SyncConfig = { url: config.url.trim(), token: config.token.trim() };
      const problem = next.url === '' ? null : syncUrlProblem(next.url);
      if (problem) return Promise.reject(new SyncError(problem, true));
      reconfiguring += 1;
      cancelTimers();
      return exclusive(async () => {
        try {
          const prev = await ports.syncState.load();
          const newRemote = prev.url !== next.url;
          if (newRemote) await ports.syncState.switchRemote(next);
          else await ports.syncState.save({ ...prev, ...next, lastError: undefined });
          failures = 0;
          stopped = false;
          setStatus({
            phase: isConfigured(next) ? 'idle' : 'disabled',
            pending: await ports.outbox.count(),
            lastError: undefined,
            stopped: false,
            ...(newRemote ? { lastSyncAt: undefined, ignoredRows: 0, rejectedSets: 0, rejectedReason: undefined } : {}),
          });
        } finally {
          reconfiguring -= 1;
        }
      });
    },
    /** Checks URL + token against the remote without touching local data. */
    async testConnection(config: SyncConfig): Promise<{ ok: true } | { ok: false; error: string }> {
      try {
        await gateway.ping({ url: config.url.trim(), token: config.token.trim() });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: messageOf(e) };
      }
    },
  };
}

export type SyncService = ReturnType<typeof createSyncService>;
