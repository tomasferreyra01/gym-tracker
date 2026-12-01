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
  /** Single-record stores keyed by a fixed name (v2: 'sync' holds the sync config/cursor). */
  meta: { key: string; value: SyncState };
}

export type Db = IDBPDatabase<GymDB>;

export function openGymDb(name = 'gym-tracker'): Promise<Db> {
  return openDB<GymDB>(name, 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const sets = db.createObjectStore('sets', { keyPath: 'id' });
        sets.createIndex('by-date', 'date');
        db.createObjectStore('outbox', { keyPath: 'id' });
        db.createObjectStore('templates', { keyPath: 'dayKey' });
        db.createObjectStore('prefs', { keyPath: 'key' });
        db.createObjectStore('plans', { keyPath: 'date' });
      }
      if (oldVersion < 2) db.createObjectStore('meta');
    },
  });
}
