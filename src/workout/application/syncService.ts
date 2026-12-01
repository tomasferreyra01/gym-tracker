import type { Ports, SyncConfig, SyncGateway, SyncOp, SyncState } from './ports';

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
  /** bumped whenever a pull changed local data, so screens know to reload */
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
  const batchSize = deps.batchSize ?? 100;
  const debounceMs = deps.debounceMs ?? 1500;
  const retryBaseMs = deps.retryBaseMs ?? 15_000;
  const retryMaxMs = deps.retryMaxMs ?? 5 * 60_000;

  let status: SyncStatus = { phase: 'disabled', pending: 0, dataVersion: 0 };
  const listeners = new Set<() => void>();
  let running: Promise<SyncStatus> | null = null;
  let rerun = false;
  let failures = 0;
  let cancelDebounce: (() => void) | null = null;
  let cancelRetry: (() => void) | null = null;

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
      ops.push(set.deleted ? { op: 'delete', id: set.id, updatedAt: set.updatedAt } : { op: 'upsert', set });
    }
    return ops;
  }

  async function push(config: SyncConfig): Promise<void> {
    for (let round = 0; round < MAX_PUSH_ROUNDS; round += 1) {
      const batch = (await ports.outbox.listPending()).slice(0, batchSize);
      if (!batch.length) return;
      const ops = await nextBatchOps(batch.map((e) => e.id));
      if (ops.length) await gateway.push(config, ops); // throws -> nothing acknowledged
      // Entries re-queued while the request was in flight are kept by acknowledge().
      await ports.outbox.acknowledge(batch);
      setStatus({ pending: await ports.outbox.count() });
    }
  }

  async function pull(state: SyncState): Promise<void> {
    const result = await gateway.pull(state, state.cursor);
    const applied = result.sets.length ? await ports.sets.applyRemote(result.sets) : 0;
    // The cursor moves only after the records are stored locally.
    if (result.cursor && result.cursor !== state.cursor) await patchState({ cursor: result.cursor });
    if (applied > 0) setStatus({ dataVersion: status.dataVersion + 1 });
  }

  function scheduleRetry() {
    cancelRetry?.();
    const delay = Math.min(retryMaxMs, retryBaseMs * 2 ** (failures - 1));
    cancelRetry = schedule(() => {
      cancelRetry = null;
      void syncNow();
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
      setStatus({ phase: 'syncing', pending });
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
      await patchState({ lastError }).catch(() => undefined);
      const pending = await ports.outbox.count().catch(() => status.pending);
      setStatus({ phase: 'error', pending, lastError });
      scheduleRetry();
      return false;
    }
  }

  function syncNow(): Promise<SyncStatus> {
    if (running) {
      rerun = true;
      return running;
    }
    cancelDebounce?.();
    cancelDebounce = null;
    cancelRetry?.();
    cancelRetry = null;
    running = (async () => {
      let again: boolean;
      do {
        rerun = false;
        again = (await runOnce()) && rerun;
      } while (again);
      return status;
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** Debounced sync, used after local writes so a burst of sets becomes one request. */
  function requestSync() {
    cancelDebounce?.();
    cancelDebounce = schedule(() => {
      cancelDebounce = null;
      void syncNow();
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
      });
      return syncNow();
    },
    /** Cancel timers (app teardown). */
    stop() {
      cancelDebounce?.();
      cancelRetry?.();
      cancelDebounce = cancelRetry = null;
    },

    syncNow,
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
     */
    async saveConfig(config: SyncConfig): Promise<void> {
      if (running) await running;
      const next: SyncConfig = { url: config.url.trim(), token: config.token.trim() };
      const prev = await ports.syncState.load();
      if (prev.url !== next.url) {
        await ports.syncState.save({ ...next });
        await ports.sets.requeueAll();
      } else {
        await ports.syncState.save({ ...prev, ...next, lastError: undefined });
      }
      failures = 0;
      setStatus({
        phase: isConfigured(next) ? 'idle' : 'disabled',
        pending: await ports.outbox.count(),
        lastError: undefined,
        ...(prev.url !== next.url ? { lastSyncAt: undefined } : {}),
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
