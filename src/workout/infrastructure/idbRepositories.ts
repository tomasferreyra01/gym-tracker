import type {
  OutboxEntry,
  OutboxRepository,
  Ports,
  PrefsRepository,
  SessionPlanRepository,
  SetRepository,
  SyncStateRepository,
  TemplateRepository,
} from '../application/ports';
import { DEFAULT_TEMPLATES } from '../domain/defaults';
import { DAY_KEYS, type SetEntry } from '../domain/types';
import type { Db } from './db';

const byOrder = (a: SetEntry, b: SetEntry) => a.setNumber - b.setNumber || a.createdAt - b.createdAt;

export function createSetRepository(db: Db, now: () => number = Date.now): SetRepository {
  return {
    async save(set) {
      const tx = db.transaction(['sets', 'outbox'], 'readwrite');
      await Promise.all([
        tx.objectStore('sets').put(set),
        tx.objectStore('outbox').put({ id: set.id, op: set.deleted ? 'delete' : 'upsert', queuedAt: now() }),
        tx.done,
      ]);
    },
    async softDelete(id, ts) {
      const tx = db.transaction(['sets', 'outbox'], 'readwrite');
      const cur = await tx.objectStore('sets').get(id);
      if (!cur) {
        await tx.done;
        return undefined;
      }
      const next: SetEntry = { ...cur, deleted: true, updatedAt: ts };
      await Promise.all([
        tx.objectStore('sets').put(next),
        tx.objectStore('outbox').put({ id, op: 'delete', queuedAt: now() }),
        tx.done,
      ]);
      return next;
    },
    get: (id) => db.get('sets', id),
    async listByDate(date) {
      const rows = await db.getAllFromIndex('sets', 'by-date', date);
      return rows.filter((s) => !s.deleted).sort(byOrder);
    },
    async listAll(includeDeleted = false) {
      const rows = await db.getAll('sets');
      return includeDeleted ? rows : rows.filter((s) => !s.deleted);
    },
    async applyRemote(sets) {
      const tx = db.transaction('sets', 'readwrite');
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
    async requeueAll() {
      const tx = db.transaction(['sets', 'outbox'], 'readwrite');
      const all = await tx.objectStore('sets').getAll();
      const queuedAt = now();
      for (const s of all) {
        await tx.objectStore('outbox').put({ id: s.id, op: s.deleted ? 'delete' : 'upsert', queuedAt });
      }
      await tx.done;
      return all.length;
    },
  };
}

export function createOutboxRepository(db: Db): OutboxRepository {
  return {
    listPending: async () => (await db.getAll('outbox')).sort((a, b) => a.queuedAt - b.queuedAt),
    async acknowledge(entries: OutboxEntry[]) {
      const tx = db.transaction('outbox', 'readwrite');
      for (const e of entries) {
        const cur = await tx.store.get(e.id);
        if (cur && cur.queuedAt <= e.queuedAt) await tx.store.delete(e.id);
      }
      await tx.done;
    },
    count: () => db.count('outbox'),
  };
}

export function createTemplateRepository(db: Db): TemplateRepository {
  const defaultFor = (dayKey: string) => DEFAULT_TEMPLATES.find((t) => t.dayKey === dayKey)!;
  return {
    async list() {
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
      await db.put('templates', t);
    },
    async reset(dayKey) {
      const seed = structuredClone(defaultFor(dayKey));
      await db.put('templates', seed);
      return seed;
    },
  };
}

export function createPrefsRepository(db: Db): PrefsRepository {
  return {
    get: (key) => db.get('prefs', key),
    async save(p) {
      await db.put('prefs', p);
    },
  };
}

export function createPlanRepository(db: Db): SessionPlanRepository {
  return {
    get: (date) => db.get('plans', date),
    async save(p) {
      await db.put('plans', p);
    },
  };
}

export function createSyncStateRepository(db: Db): SyncStateRepository {
  return {
    load: async () => (await db.get('meta', 'sync')) ?? { url: '', token: '' },
    async save(state) {
      await db.put('meta', state, 'sync');
    },
  };
}

export function createIdbPorts(db: Db, now: () => number = Date.now): Ports {
  return {
    sets: createSetRepository(db, now),
    outbox: createOutboxRepository(db),
    templates: createTemplateRepository(db),
    prefs: createPrefsRepository(db),
    plans: createPlanRepository(db),
    syncState: createSyncStateRepository(db),
  };
}
