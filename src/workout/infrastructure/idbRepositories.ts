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
  WeeklyOrderRepository,
} from '../application/ports';
import { DEFAULT_ROUTINES } from '../domain/defaults';
import { DEFAULT_WEEKLY_ORDER, normalizeOrder, orderFromSchedule } from '../domain/weeklyOrder';
import type { Routine, SetEntry } from '../domain/types';
import { normalizeName } from '../domain/units';
import { bySetOrder } from '../domain/sets';
import { META_OUTBOX_SEQ, META_SCHEDULE, META_SYNC, META_WEEKLY_ORDER, planId, type Db, type DbSource } from './db';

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

/** Number for a set joining the live sets of its date, exercise and side (`set` itself is not counted). */
async function nextSetNumber(tx: WriteTx, set: Pick<SetEntry, 'id' | 'date' | 'exercise' | 'side'>): Promise<number> {
  const key = normalizeName(set.exercise);
  const last = (await tx.objectStore('sets').index('by-date').getAll(set.date))
    .filter((s) => !s.deleted && s.id !== set.id && s.side === set.side && normalizeName(s.exercise) === key)
    .reduce((max, s) => Math.max(max, s.setNumber), 0);
  return last + 1;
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
      const set: SetEntry = { ...draft, setNumber: await nextSetNumber(tx, draft) };
      await tx.objectStore('sets').put(set);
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
      // Moved to the other side: its old number may already be taken there.
      if (next.side !== cur.side) next.setNumber = await nextSetNumber(tx, next);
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
      return rows.filter((s) => !s.deleted).sort(bySetOrder);
    },
    async listBetween(from, to) {
      const rows = await (await open()).getAllFromIndex('sets', 'by-date', IDBKeyRange.bound(from, to));
      return rows.filter((s) => !s.deleted).sort(bySetOrder);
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
  const seedIndex = (r: Routine) => DEFAULT_ROUTINES.findIndex((d) => d.id === r.id);
  /** The seeded routines in their usual order, then the user's own by title. */
  const byOrder = (a: Routine, b: Routine) => {
    const [ia, ib] = [seedIndex(a), seedIndex(b)];
    if (ia >= 0 || ib >= 0) return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  };
  return {
    async list() {
      const db = await open();
      const stored = await db.getAll('templates');
      if (stored.length) return stored.sort(byOrder);
      const seeds = structuredClone(DEFAULT_ROUTINES);
      const tx = db.transaction('templates', 'readwrite');
      for (const seed of seeds) await tx.store.put(seed);
      await tx.done;
      return seeds;
    },
    async save(routine) {
      await (await open()).put('templates', routine);
    },
    async reset(id) {
      const seed = DEFAULT_ROUTINES.find((r) => r.id === id);
      if (!seed) return undefined;
      const fresh = structuredClone(seed);
      await (await open()).put('templates', fresh);
      return fresh;
    },
    async remove(id) {
      await (await open()).delete('templates', id);
    },
  };
}

export function createWeeklyOrderRepository(open: DbSource): WeeklyOrderRepository {
  return {
    async load() {
      const db = await open();
      const stored = normalizeOrder(await db.get('meta', META_WEEKLY_ORDER));
      if (stored) return stored;
      // Before the weekly order there was a routine (or rest) per weekday. The first read turns
      // that schedule into the order it stood for and drops it, in one transaction.
      const tx = db.transaction('meta', 'readwrite');
      const migrated = normalizeOrder(await tx.store.get(META_WEEKLY_ORDER)) ?? orderFromSchedule(await tx.store.get(META_SCHEDULE));
      if (migrated) {
        await tx.store.put(migrated, META_WEEKLY_ORDER);
        await tx.store.delete(META_SCHEDULE);
      }
      await tx.done;
      return migrated ?? [...DEFAULT_WEEKLY_ORDER];
    },
    async save(order) {
      await (await open()).put('meta', normalizeOrder(order) ?? [], META_WEEKLY_ORDER);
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
    async get(date, routineId) {
      const stored = await (await open()).get('plans', planId(date, routineId));
      if (!stored) return undefined;
      const { id: _id, ...plan } = stored;
      return plan;
    },
    async save(p) {
      await (await open()).put('plans', { ...p, id: planId(p.date, p.routineId) });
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
    weeklyOrder: createWeeklyOrderRepository(open),
    prefs: createPrefsRepository(open),
    plans: createPlanRepository(open),
    syncState: createSyncStateRepository(open),
  };
}
