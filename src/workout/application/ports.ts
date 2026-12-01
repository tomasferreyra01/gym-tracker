import type { DayTemplate, ExercisePrefs, SetEntry } from '../domain/types';
import type { SessionPlan } from '../domain/templates';

export interface OutboxEntry {
  /** id of the set this entry refers to (one pending entry per set; latest op wins) */
  id: string;
  op: 'upsert' | 'delete';
  queuedAt: number;
}

export interface SetRepository {
  /** Persist locally and enqueue an outbox entry atomically. */
  save(set: SetEntry): Promise<void>;
  /** Soft delete (deleted + updatedAt) and enqueue a 'delete' outbox entry. */
  softDelete(id: string, now: number): Promise<SetEntry | undefined>;
  get(id: string): Promise<SetEntry | undefined>;
  /** Live (non-deleted) sets for a date, ordered by setNumber/createdAt. */
  listByDate(date: string): Promise<SetEntry[]>;
  /** All records including soft-deleted ones (sync needs tombstones). */
  listAll(includeDeleted?: boolean): Promise<SetEntry[]>;
  /**
   * Merge records coming from a remote source (T4 pull): last-write-wins on updatedAt,
   * does NOT enqueue outbox entries. Returns the number of records applied.
   */
  applyRemote(sets: SetEntry[]): Promise<number>;
  /** Queue every stored set (tombstones included) again, e.g. after pointing sync at a new Sheet. */
  requeueAll(): Promise<number>;
}

export interface OutboxRepository {
  listPending(): Promise<OutboxEntry[]>;
  /** Remove entries once flushed; an entry re-queued since `queuedAt` is kept. */
  acknowledge(entries: OutboxEntry[]): Promise<void>;
  count(): Promise<number>;
}

export interface TemplateRepository {
  /** Returns all five days, seeding defaults on first use. */
  list(): Promise<DayTemplate[]>;
  save(template: DayTemplate): Promise<void>;
  reset(dayKey: DayTemplate['dayKey']): Promise<DayTemplate>;
}

export interface PrefsRepository {
  get(key: string): Promise<ExercisePrefs | undefined>;
  save(prefs: ExercisePrefs): Promise<void>;
}

export interface SessionPlanRepository {
  get(date: string): Promise<SessionPlan | undefined>;
  save(plan: SessionPlan): Promise<void>;
}

/** One change sent to the remote store. A delete only carries what a tombstone needs. */
export type SyncOp = { op: 'upsert'; set: SetEntry } | { op: 'delete'; id: string; updatedAt: number };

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
}

/** Remote store. Every method rejects unless the remote explicitly confirmed success. */
export interface SyncGateway {
  push(config: SyncConfig, ops: SyncOp[]): Promise<void>;
  pull(config: SyncConfig, since?: string): Promise<PullResult>;
  ping(config: SyncConfig): Promise<void>;
}

/** Sync configuration and bookkeeping, kept on the device. */
export interface SyncState extends SyncConfig {
  cursor?: string;
  lastSyncAt?: number;
  lastError?: string;
}

export interface SyncStateRepository {
  load(): Promise<SyncState>;
  save(state: SyncState): Promise<void>;
}

export interface Ports {
  sets: SetRepository;
  outbox: OutboxRepository;
  templates: TemplateRepository;
  prefs: PrefsRepository;
  plans: SessionPlanRepository;
  syncState: SyncStateRepository;
}
