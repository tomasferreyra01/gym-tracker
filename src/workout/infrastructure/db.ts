import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DayTemplate, ExercisePrefs, SetEntry } from '../domain/types';
import type { SessionPlan } from '../domain/templates';
import type { OutboxEntry, SyncState } from '../application/ports';

export interface GymDB extends DBSchema {
  sets: { key: string; value: SetEntry; indexes: { 'by-date': string } };
  outbox: { key: string; value: OutboxEntry };
  templates: { key: string; value: DayTemplate };
  prefs: { key: string; value: ExercisePrefs };
  plans: { key: string; value: SessionPlan };
  /**
   * Single-record store keyed by a fixed name:
   * - 'sync' (v2): sync config/cursor
   * - 'outboxSeq' (v3): last sequence number handed to an outbox entry
   */
  meta: { key: string; value: SyncState | number };
}

export type Db = IDBPDatabase<GymDB>;

export const META_SYNC = 'sync';
export const META_OUTBOX_SEQ = 'outboxSeq';

/**
 * - blocked: this tab needs a schema upgrade but another tab still holds the old version open.
 * - blocking: another tab needs an upgrade; this connection was closed to let it proceed.
 * - terminated: the browser closed the connection abnormally (storage pressure, crash, iOS eviction).
 */
export type DbEvent = 'blocked' | 'blocking' | 'terminated';

export function openGymDb(name = 'gym-tracker', onEvent: (event: DbEvent) => void = () => undefined): Promise<Db> {
  return openDB<GymDB>(name, 3, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const sets = db.createObjectStore('sets', { keyPath: 'id' });
        sets.createIndex('by-date', 'date');
        db.createObjectStore('outbox', { keyPath: 'id' });
        db.createObjectStore('templates', { keyPath: 'dayKey' });
        db.createObjectStore('prefs', { keyPath: 'key' });
        db.createObjectStore('plans', { keyPath: 'date' });
      }
      if (oldVersion < 2) db.createObjectStore('meta');
      if (oldVersion >= 1 && oldVersion < 3) {
        // v3: outbox entries are ordered by a persistent counter instead of the wall clock.
        // Pending entries keep their order (and stay pending) under the new numbering.
        const outbox = tx.objectStore('outbox');
        const pending = (await outbox.getAll()) as unknown as { id: string; queuedAt?: number }[];
        pending.sort((a, b) => (a.queuedAt ?? 0) - (b.queuedAt ?? 0));
        let seq = 0;
        for (const entry of pending) await outbox.put({ id: entry.id, seq: ++seq });
        await tx.objectStore('meta').put(seq, META_OUTBOX_SEQ);
      }
    },
    blocked: () => onEvent('blocked'),
    blocking(_currentVersion, _blockedVersion, event) {
      // Holding the connection open would freeze the other tab's upgrade forever.
      (event.target as IDBDatabase | null)?.close();
      onEvent('blocking');
    },
    terminated: () => onEvent('terminated'),
  });
}

/** Hands out the open database, opening it on first use and again after it was lost. */
export type DbSource = () => Promise<Db>;

export function createDbSource(name?: string, onEvent: (event: DbEvent) => void = () => undefined): DbSource {
  let opened: Promise<Db> | null = null;
  return () => {
    if (!opened) {
      const attempt: Promise<Db> = openGymDb(name, (event) => {
        // The connection is gone in both cases: the next caller gets a fresh one.
        if (event !== 'blocked' && opened === attempt) opened = null;
        onEvent(event);
      });
      opened = attempt;
      attempt.catch(() => {
        if (opened === attempt) opened = null;
      });
    }
    return opened;
  };
}
