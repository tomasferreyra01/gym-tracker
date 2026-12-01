import type { ExercisePrefs, Routine, RoutineId, SetEntry, WeeklyOrder } from '../domain/types';
import type { SessionPlan } from '../domain/templates';

export interface OutboxEntry {
  /** id of the set this entry refers to (one pending entry per set; the stored record is what gets sent) */
  id: string;
  /**
   * Position in a persistent, strictly increasing counter, bumped every time the set is queued.
   * Unlike a wall-clock time it cannot repeat or go backwards, so "was this re-queued since I
   * read it?" is always answerable.
   */
  seq: number;
}

/** What a drop segment brings of its own; everything else comes from the set it belongs to. */
export type DropSegment = Pick<SetEntry, 'id' | 'weight' | 'unit' | 'reps' | 'rir' | 'note' | 'createdAt' | 'updatedAt'>;

export interface SetRepository {
  /** Persist locally and enqueue an outbox entry atomically. */
  save(set: SetEntry): Promise<void>;
  /**
   * Store a new set, numbering it after the live sets of the same date, exercise and side. The
   * number is computed inside the write transaction, so concurrent calls never share one.
   */
  append(set: Omit<SetEntry, 'setNumber' | 'drop'>): Promise<SetEntry>;
  /**
   * Store a new drop segment of the set `parentId` belongs to (the main segment or any of its
   * drops). The drop takes that set's date, weekday, routine, exercise, side and `setNumber`, and
   * the next `drop` position, all read inside the write transaction: a drop never gets a set
   * number of its own. Returns undefined when the parent does not exist or is deleted, or when
   * the set already has MAX_DROPS drops.
   */
  appendDrop(parentId: string, segment: DropSegment): Promise<SetEntry | undefined>;
  /**
   * Read-modify-write of a live set in one transaction. `updatedAt` is stamped as
   * `max(now, stored + 1)`: it always moves forward, even if this device's clock is behind the
   * one that wrote the stored version, so the change is never discarded as stale by the remote.
   * A set moved to another side is renumbered after the sets already on that side, in the same
   * transaction, and takes its drops with it. A drop always stays on the side and number of its
   * set. Returns undefined when the set does not exist or is deleted.
   */
  update(id: string, now: number, change: (current: SetEntry) => SetEntry): Promise<SetEntry | undefined>;
  /**
   * Soft delete (deleted + monotonic updatedAt, see `update`) and enqueue an outbox entry.
   * Deleting a main segment deletes its drops with it, each as its own tombstone, in the same
   * transaction; deleting a drop removes that segment only.
   */
  softDelete(id: string, now: number): Promise<SetEntry | undefined>;
  get(id: string): Promise<SetEntry | undefined>;
  /** Live (non-deleted) sets for a date, ordered by setNumber/createdAt. */
  listByDate(date: string): Promise<SetEntry[]>;
  /** Live sets dated `from`..`to`, both included. */
  listBetween(from: string, to: string): Promise<SetEntry[]>;
  /** All records including soft-deleted ones (sync needs tombstones). */
  listAll(includeDeleted?: boolean): Promise<SetEntry[]>;
  /**
   * Merge records coming from a remote source (T4 pull): last-write-wins on updatedAt,
   * does NOT enqueue outbox entries. Returns the number of records applied.
   */
  applyRemote(sets: SetEntry[]): Promise<number>;
}

export interface OutboxRepository {
  listPending(): Promise<OutboxEntry[]>;
  /** Remove entries once flushed; an entry re-queued since it was listed (higher `seq`) is kept. */
  acknowledge(entries: OutboxEntry[]): Promise<void>;
  count(): Promise<number>;
}

export interface TemplateRepository {
  /** Every routine, in stored order; the defaults are seeded on first use. */
  list(): Promise<Routine[]>;
  /** Stores a routine, new or changed. */
  save(routine: Routine): Promise<void>;
  /** Puts a seeded routine back to its default; undefined for a routine the user created. */
  reset(id: RoutineId): Promise<Routine | undefined>;
  /** Removes a routine. Sets logged under it keep its id. */
  remove(id: RoutineId): Promise<void>;
}

/** The order routines are done in each week. Lives on the device only. */
export interface WeeklyOrderRepository {
  /** The stored order; the default one until the user changes it. */
  load(): Promise<WeeklyOrder>;
  save(order: WeeklyOrder): Promise<void>;
}

export interface PrefsRepository {
  get(key: string): Promise<ExercisePrefs | undefined>;
  save(prefs: ExercisePrefs): Promise<void>;
}

export interface SessionPlanRepository {
  get(date: string, routineId: RoutineId): Promise<SessionPlan | undefined>;
  save(plan: SessionPlan): Promise<void>;
}

/**
 * One change sent to the remote store. A delete also carries the full record so a remote that
 * never saw the set can still store its tombstone.
 */
export type SyncOp = { op: 'upsert'; set: SetEntry } | { op: 'delete'; id: string; updatedAt: number; set: SetEntry };

export interface SyncConfig {
  /** Apps Script web app URL (…/exec). */
  url: string;
  /** Shared secret; must match the SYNC_TOKEN script property. */
  token: string;
}

export interface PullResult {
  sets: SetEntry[];
  /** Opaque server cursor to send as `since` on the next pull. */
  cursor?: string;
  /** Remote rows that were not valid sets (hand-edited Sheet rows) and were left out of `sets`. */
  dropped: number;
}

/** A change the remote refused because the record itself is not acceptable (never retried as is). */
export interface RejectedChange {
  id: string;
  /** name of the offending field, as reported by the remote */
  reason: string;
}

/**
 * A sync failure. `permanent` means repeating the same request cannot succeed (wrong token,
 * unusable URL, outdated script): the user has to change something first.
 */
export class SyncError extends Error {
  constructor(
    message: string,
    readonly permanent = false,
  ) {
    super(message);
    this.name = 'SyncError';
  }
}

export interface PushResult {
  /**
   * Remote versions that were newer than the change we sent (which the remote therefore
   * discarded). Applying them locally makes this device converge on what the remote holds.
   */
  current: SetEntry[];
  /** Changes the remote refused as invalid. They count as delivered: resending cannot help. */
  rejected: RejectedChange[];
}

/**
 * Remote store. Every method rejects (with a `SyncError` when it knows why) unless the remote
 * explicitly confirmed success.
 */
export interface SyncGateway {
  push(config: SyncConfig, ops: SyncOp[]): Promise<PushResult>;
  pull(config: SyncConfig, since?: string): Promise<PullResult>;
  ping(config: SyncConfig): Promise<void>;
}

/** Sync configuration and bookkeeping, kept on the device. */
export interface SyncState extends SyncConfig {
  cursor?: string;
  lastSyncAt?: number;
  lastError?: string;
  /** Invalid remote rows skipped by pulls since this remote was connected. */
  ignoredRows?: number;
  /** Sets the remote refused as invalid (id -> offending field); they exist only on this device. */
  rejected?: Record<string, string>;
}

export interface SyncStateRepository {
  load(): Promise<SyncState>;
  save(state: SyncState): Promise<void>;
  /**
   * Point sync at a different remote, atomically: store the new config with every piece of
   * bookkeeping of the old remote (cursor, last sync, errors) dropped, and queue every stored
   * set (tombstones included) so the new remote receives the full history.
   */
  switchRemote(config: SyncConfig): Promise<void>;
}

export interface Ports {
  sets: SetRepository;
  outbox: OutboxRepository;
  templates: TemplateRepository;
  weeklyOrder: WeeklyOrderRepository;
  prefs: PrefsRepository;
  plans: SessionPlanRepository;
  syncState: SyncStateRepository;
}
