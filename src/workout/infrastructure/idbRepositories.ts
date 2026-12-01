import type {
  OutboxEntry,
  OutboxRepository,
  Ports,
  PrefsRepository,
  SessionPlanRepository,
  SetRepository,
  SyncState,
  SyncStateRepository,
  TemplateRepository,
} from '../application/ports';
import { DEFAULT_TEMPLATES } from '../domain/defaults';
import { DAY_KEYS, type SetEntry } from '../domain/types';
import { normalizeName } from '../domain/units';
import { META_OUTBOX_SEQ, META_SYNC, type Db, type DbSource } from './db';

const byOrder = (a: SetEntry, b: SetEntry) => a.setNumber - b.setNumber || a.createdAt - b.createdAt;

/** Transaction for anything that changes sets: the set, its outbox entry and the outbox counter commit together. */
const writeTx = (db: Db) => db.transaction(['sets', 'outbox', 'meta'], 'readwrite');
type WriteTx = ReturnType<typeof writeTx>;

/** Queues `ids` for sync, each with the next value of the persistent outbox counter. */
async function enqueue(tx: WriteTx, ids: string[]): Promise<void> {
  const meta = tx.objectStore('meta');
  let seq = ((await meta.get(META_OUTBOX_SEQ)) as number | undefined) ?? 0;
  for (const id of ids) await tx.objectStore('outbox').put({ id, seq: ++seq });
  await meta.put(seq, META_OUTBOX_SEQ);
}

/** Always moves forward, even when this device's clock is behind whoever wrote `previous`. */
const stampAfter = (previous: number, now: number) => Math.max(now, previous + 1);

export function createSetRepository(open: DbSource): SetRepository {
  return {
    async save(set) {
      const tx = writeTx(await open());
      await tx.objectStore('sets').put(set);
      await enqueue(tx, [set.id]);
      await tx.done;
    },
    async append(draft) {
      const tx = writeTx(await open());
      const sets = tx.objectStore('sets');
      const key = normalizeName(draft.exercise);
      const last = (await sets.index('by-date').getAll(draft.date))
        .filter((s) => !s.deleted && s.side === draft.side && normalizeName(s.exercise) === key)
        .reduce((max, s) => Math.max(max, s.setNumber), 0);
      const set: SetEntry = { ...draft, setNumber: last + 1 };
      await sets.put(set);
      await enqueue(tx, [set.id]);
      await tx.done;
      return set;
    },
    async update(id, now, change) {
      const tx = writeTx(await open());
      const cur = await tx.objectStore('sets').get(id);
      if (!cur || cur.deleted) {
        await tx.done;
        return undefined;
      }
      const next: SetEntry = { ...change(cur), id, updatedAt: stampAfter(cur.updatedAt, now) };
      await tx.objectStore('sets').put(next);
      await enqueue(tx, [id]);
      await tx.done;
      return next;
    },
    async softDelete(id, now) {
      const tx = writeTx(await open());
      const cur = await tx.objectStore('sets').get(id);
      if (!cur) {
        await tx.done;
        return undefined;
      }
      const next: SetEntry = { ...cur, deleted: true, updatedAt: stampAfter(cur.updatedAt, now) };
      await tx.objectStore('sets').put(next);
      await enqueue(tx, [id]);
      await tx.done;
      return next;
    },
    get: async (id) => (await open()).get('sets', id),
    async listByDate(date) {
      const rows = await (await open()).getAllFromIndex('sets', 'by-date', date);
      return rows.filter((s) => !s.deleted).sort(byOrder);
    },
    async listAll(includeDeleted = false) {
      const rows = await (await open()).getAll('sets');
      return includeDeleted ? rows : rows.filter((s) => !s.deleted);
    },
    async applyRemote(sets) {
      const tx = (await open()).transaction('sets', 'readwrite');
      let applied = 0;
      for (const remote of sets) {
        const local = await tx.store.get(remote.id);
        if (!local || remote.updatedAt > local.updatedAt) {
          await tx.store.put(remote);
          applied += 1;
        }
      }
      await tx.done;
      return applied;
    },
  };
}

export function createOutboxRepository(open: DbSource): OutboxRepository {
  return {
    listPending: async () => (await (await open()).getAll('outbox')).sort((a, b) => a.seq - b.seq),
    async acknowledge(entries: OutboxEntry[]) {
      const tx = (await open()).transaction('outbox', 'readwrite');
      for (const e of entries) {
        const cur = await tx.store.get(e.id);
        if (cur && cur.seq === e.seq) await tx.store.delete(e.id);
      }
      await tx.done;
    },
    count: async () => (await open()).count('outbox'),
  };
}

export function createTemplateRepository(open: DbSource): TemplateRepository {
  const defaultFor = (dayKey: string) => DEFAULT_TEMPLATES.find((t) => t.dayKey === dayKey)!;
  return {
    async list() {
      const db = await open();
      const stored = new Map((await db.getAll('templates')).map((t) => [t.dayKey, t]));
      const missing = DAY_KEYS.filter((k) => !stored.has(k));
      if (missing.length) {
        const tx = db.transaction('templates', 'readwrite');
        for (const k of missing) {
          const seed = structuredClone(defaultFor(k));
          stored.set(k, seed);
          await tx.store.put(seed);
        }
        await tx.done;
      }
      return DAY_KEYS.map((k) => stored.get(k)!);
    },
    async save(t) {
      await (await open()).put('templates', t);
    },
    async reset(dayKey) {
      const seed = structuredClone(defaultFor(dayKey));
      await (await open()).put('templates', seed);
      return seed;
    },
  };
}

export function createPrefsRepository(open: DbSource): PrefsRepository {
  return {
    get: async (key) => (await open()).get('prefs', key),
    async save(p) {
      await (await open()).put('prefs', p);
    },
  };
}

export function createPlanRepository(open: DbSource): SessionPlanRepository {
  return {
    get: async (date) => (await open()).get('plans', date),
    async save(p) {
      await (await open()).put('plans', p);
    },
  };
}

export function createSyncStateRepository(open: DbSource): SyncStateRepository {
  return {
    load: async () => ((await (await open()).get('meta', META_SYNC)) as SyncState | undefined) ?? { url: '', token: '' },
    async save(state) {
      await (await open()).put('meta', state, META_SYNC);
    },
    async switchRemote(config) {
      const tx = writeTx(await open());
      await tx.objectStore('meta').put({ url: config.url, token: config.token }, META_SYNC);
      await enqueue(tx, await tx.objectStore('sets').getAllKeys());
      await tx.done;
    },
  };
}

/** Accepts an open database (tests) or a source that can reopen it after the connection is lost. */
export function createIdbPorts(db: Db | DbSource): Ports {
  const open: DbSource = typeof db === 'function' ? db : () => Promise.resolve(db);
  return {
    sets: createSetRepository(open),
    outbox: createOutboxRepository(open),
    templates: createTemplateRepository(open),
    prefs: createPrefsRepository(open),
    plans: createPlanRepository(open),
    syncState: createSyncStateRepository(open),
  };
}
