import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { dayKeyOf } from '../domain/dates';
import { DEFAULT_ROUTINES } from '../domain/defaults';
import { legacyRoutineId } from '../domain/routines';
import type { DayKey, ExercisePrefs, Routine, RoutineId, SetEntry, WeeklyOrder } from '../domain/types';
import type { SessionPlan } from '../domain/templates';
import type { OutboxEntry, SyncState } from '../application/ports';

export interface GymDB extends DBSchema {
  sets: { key: string; value: SetEntry; indexes: { 'by-date': string } };
  outbox: { key: string; value: OutboxEntry };
  /** v5: routines keyed by their own id (they were keyed by weekday before). */
  templates: { key: string; value: Routine };
  prefs: { key: string; value: ExercisePrefs };
  /** v4: one plan per date and routine, keyed by `planId`. */
  plans: { key: string; value: SessionPlan & { id: string } };
  /**
   * Single-record store keyed by a fixed name:
   * - 'sync' (v2): sync config/cursor
   * - 'outboxSeq' (v3): last sequence number handed to an outbox entry
   * - 'weeklyOrder' (v5): the order routines are done in each week
   * - 'schedule' (v5, retired): the routine planned for each weekday. Turned into 'weeklyOrder'
   *   and deleted the first time the order is read; no version bump, `meta` is key/value.
   */
  meta: { key: string; value: SyncState | number | WeeklyOrder };
}

export type Db = IDBPDatabase<GymDB>;

export const META_SYNC = 'sync';
export const META_OUTBOX_SEQ = 'outboxSeq';
export const META_WEEKLY_ORDER = 'weeklyOrder';
/** Retired: only read to migrate it. */
export const META_SCHEDULE = 'schedule';

export const planId = (date: string, routineId: RoutineId) => `${date}|${routineId}`;

/** Before v5 a set's `dayKey` named its routine, and weekends were logged as Monday's. */
type LegacyDayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri';
const legacyDayKeyOf = (date: string): LegacyDayKey => {
  const day = dayKeyOf(date);
  return legacyRoutineId(day) ? (day as LegacyDayKey) : 'mon';
};

/**
 * - blocked: this tab needs a schema upgrade but another tab still holds the old version open.
 * - blocking: another tab needs an upgrade; this connection was closed to let it proceed.
 * - terminated: the browser closed the connection abnormally (storage pressure, crash, iOS eviction).
 */
export type DbEvent = 'blocked' | 'blocking' | 'terminated';

export function openGymDb(name = 'gym-tracker', onEvent: (event: DbEvent) => void = () => undefined): Promise<Db> {
  return openDB<GymDB>(name, 5, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const sets = db.createObjectStore('sets', { keyPath: 'id' });
        sets.createIndex('by-date', 'date');
        db.createObjectStore('outbox', { keyPath: 'id' });
        db.createObjectStore('templates', { keyPath: 'id' });
        db.createObjectStore('prefs', { keyPath: 'key' });
        db.createObjectStore('plans', { keyPath: 'id' });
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
      if (oldVersion >= 1 && oldVersion < 4) {
        // v4: plans used to be keyed by date alone, so a swap leaked into every template chosen
        // that day. Each old plan goes to the template that was in use: the one its date's sets
        // were logged under, else the weekday's.
        const old = (await tx.objectStore('plans').getAll()) as unknown as (Omit<SessionPlan, 'routineId'> & { dayKey?: string })[];
        db.deleteObjectStore('plans');
        const plans = db.createObjectStore('plans', { keyPath: 'id' });
        for (const plan of old) {
          const logged = await tx.objectStore('sets').index('by-date').getAll(plan.date);
          const newest = logged.reduce<SetEntry | undefined>((last, s) => (!last || s.createdAt > last.createdAt ? s : last), undefined);
          const dayKey: string = newest?.dayKey ?? legacyDayKeyOf(plan.date);
          await plans.put({ ...plan, dayKey, id: planId(plan.date, dayKey) } as never);
        }
      }
      if (oldVersion >= 1 && oldVersion < 5) {
        // v5: routines get an identity of their own. Until now the weekday was the routine
        // (Monday = Push…), so changing the split would have compared Monday's new routine with
        // the old Monday one. Everything stored is given the routine its weekday meant back then.
        const oldRoutines = (await tx.objectStore('templates').getAll()) as unknown as { dayKey: string; title: string; exercises: string[] }[];
        db.deleteObjectStore('templates');
        const routines = db.createObjectStore('templates', { keyPath: 'id' });
        const kept = new Set<RoutineId>();
        for (const old of oldRoutines) {
          const id = legacyRoutineId(old.dayKey);
          if (!id) continue;
          // The default title of Upper changed; a title the user typed is left alone.
          const title = id === 'upper' && old.title === 'UPPER' ? 'TORSO' : old.title;
          await routines.put({ id, title, exercises: old.exercises });
          kept.add(id);
        }
        // An empty store is seeded on first use; a partly filled one would never be completed.
        if (kept.size) for (const seed of DEFAULT_ROUTINES) if (!kept.has(seed.id)) await routines.put(structuredClone(seed));

        // Sets: `routineId` from what the stored day meant, `dayKey` becomes the real weekday.
        // `updatedAt` moves by exactly 1 ms so the Sheet takes the new field, while a later edit
        // made on another device (stamped with its clock) still wins over this rewrite, and two
        // devices migrating the same set produce the same record.
        const sets = tx.objectStore('sets');
        const ids: string[] = [];
        for (let cursor = await sets.openCursor(); cursor; cursor = await cursor.continue()) {
          const old = cursor.value as Omit<SetEntry, 'routineId'> & { routineId?: RoutineId };
          const day = dayKeyOf(old.date) as DayKey | undefined;
          await cursor.update({ ...old, dayKey: day ?? old.dayKey, routineId: legacyRoutineId(old.dayKey) ?? 'push', updatedAt: old.updatedAt + 1 });
          ids.push(old.id);
        }
        // Every set changed: all of them go through the outbox again, the ones that were already
        // waiting first and in their order.
        const meta = tx.objectStore('meta');
        const outbox = tx.objectStore('outbox');
        const waiting = (await outbox.getAll()).sort((a, b) => a.seq - b.seq).map((e) => e.id);
        let seq = ((await meta.get(META_OUTBOX_SEQ)) as number | undefined) ?? 0;
        for (const id of new Set([...waiting, ...ids])) await outbox.put({ id, seq: ++seq });
        await meta.put(seq, META_OUTBOX_SEQ);

        const plans = tx.objectStore('plans');
        const oldPlans = (await plans.getAll()) as unknown as (Omit<SessionPlan, 'routineId'> & { dayKey: string; id: string })[];
        await plans.clear();
        for (const { dayKey, id: _id, ...plan } of oldPlans) {
          const routineId = legacyRoutineId(dayKey);
          if (routineId) await plans.put({ ...plan, routineId, id: planId(plan.date, routineId) });
        }
        // The weekly order is not written here: without a stored one the default order applies.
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
