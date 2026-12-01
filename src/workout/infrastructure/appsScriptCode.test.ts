import { describe, expect, it } from 'vitest';
import source from '../../../apps-script/Code.gs?raw';
import { makeSet } from '../domain/testUtils';
import type { SetEntry } from '../domain/types';
import { parseRemoteSet } from './appsScriptGateway';

type Rec = SetEntry & { syncedAt?: string };
interface PureApi {
  HEADERS: string[];
  applyOps(
    records: Record<string, Rec>,
    ops: unknown[],
    syncedAt: string,
  ): { changedIds: string[]; applied: number; skipped: number; current: SetEntry[] };
  nextSyncedAt(records: Record<string, Partial<Rec>>, nowMs: number): string;
  backfillSyncedAt(records: Record<string, Partial<Rec>>, syncedAt: string): string[];
  contiguousRuns(rowNumbers: number[]): { start: number; count: number }[];
  toIso(ms: unknown): string;
  selectSince(records: Record<string, Rec>, since?: string): { sets: SetEntry[]; cursor: string | null };
  columnMap(header: unknown[]): Record<string, number>;
  rowToRecord(row: unknown[], col: Record<string, number>): Rec;
  recordToRow(record: Rec, col: Record<string, number>, width: number, base: unknown[] | null): unknown[];
}

/** Evaluates the real Apps Script file and exposes its pure functions (no Google services run). */
const gs = new Function(`${source}\nreturn { HEADERS, applyOps, selectSince, columnMap, rowToRecord, recordToRow, nextSyncedAt, backfillSyncedAt, contiguousRuns, toIso };`)() as PureApi;

const T1 = '2026-01-05T10:00:00.000Z';
const T2 = '2026-01-06T10:00:00.000Z';

describe('Code.gs applyOps', () => {
  it('inserts, then updates only when updatedAt is newer (retries are idempotent)', () => {
    const records: Record<string, Rec> = {};
    const v1 = makeSet({ id: 'a', weight: 100, updatedAt: 10 });
    expect(gs.applyOps(records, [{ op: 'upsert', set: v1 }], T1)).toEqual({ changedIds: ['a'], applied: 1, skipped: 0, current: [] });
    expect(gs.applyOps(records, [{ op: 'upsert', set: v1 }], T2)).toMatchObject({ applied: 0, skipped: 1 });
    expect(gs.applyOps(records, [{ op: 'upsert', set: { ...v1, weight: 80, updatedAt: 5 } }], T2).applied).toBe(0);
    expect(records.a).toMatchObject({ weight: 100, syncedAt: T1 });
    expect(gs.applyOps(records, [{ op: 'upsert', set: { ...v1, weight: 120, updatedAt: 20 } }], T2).applied).toBe(1);
    expect(records.a).toMatchObject({ weight: 120, updatedAt: 20, syncedAt: T2 });
  });

  it('soft deletes keep the row as a tombstone and respect last-write-wins', () => {
    const set = makeSet({ id: 'a', updatedAt: 10 });
    const records: Record<string, Rec> = { a: { ...set, syncedAt: T1 } };
    expect(gs.applyOps(records, [{ op: 'delete', id: 'a', updatedAt: 5 }], T2).applied).toBe(0); // stale delete
    expect(records.a.deleted).toBeUndefined();
    expect(gs.applyOps(records, [{ op: 'delete', id: 'a', updatedAt: 30 }], T2).applied).toBe(1);
    expect(records.a).toMatchObject({ exercise: set.exercise, deleted: true, updatedAt: 30, syncedAt: T2 });
    // an older edit cannot resurrect it; a newer one can
    expect(gs.applyOps(records, [{ op: 'upsert', set: { ...set, updatedAt: 20 } }], T2).applied).toBe(0);
    expect(gs.applyOps(records, [{ op: 'upsert', set: { ...set, updatedAt: 40 } }], T2).applied).toBe(1);
    expect(records.a.deleted).toBe(false);
  });

  it('skips malformed ops and deletes that carry no record for an unknown id', () => {
    const records: Record<string, Rec> = {};
    const result = gs.applyOps(records, [{ op: 'delete', id: 'ghost', updatedAt: 1 }, { op: 'upsert', set: { id: 'x' } }, { op: 'nope' }, null], T1);
    expect(result).toEqual({ changedIds: [], applied: 0, skipped: 4, current: [] });
    expect(records).toEqual({});
  });

  it('stores a tombstone row for a delete of a set the sheet has never seen', () => {
    // e.g. a new Sheet: the set was created and deleted before it was ever pushed here.
    const set = makeSet({ id: 'gone', updatedAt: 10 });
    const records: Record<string, Rec> = {};
    const result = gs.applyOps(records, [{ op: 'delete', id: 'gone', updatedAt: 30, set: { ...set, deleted: true, updatedAt: 30 } }], T1);
    expect(result).toMatchObject({ changedIds: ['gone'], applied: 1, skipped: 0 });
    expect(records.gone).toEqual({ ...set, deleted: true, updatedAt: 30, syncedAt: T1 });
    // The tombstone is a complete row, so other devices accept it on pull.
    const pulled = gs.selectSince(records).sets[0];
    expect(parseRemoteSet(pulled)).toEqual({ ...set, deleted: true, updatedAt: 30 });
    // A record that belongs to another id is not accepted as the tombstone.
    expect(gs.applyOps(records, [{ op: 'delete', id: 'other', updatedAt: 30, set }], T1).applied).toBe(0);
  });

  it('answers a stale change with the newer version the sheet holds, and nothing for an idempotent retry', () => {
    const stored = makeSet({ id: 'a', weight: 140, updatedAt: 9000 });
    const gone = makeSet({ id: 'b', updatedAt: 9000, deleted: true });
    const records: Record<string, Rec> = { a: { ...stored, syncedAt: T1 }, b: { ...gone, syncedAt: T1 } };
    const result = gs.applyOps(
      records,
      [
        { op: 'upsert', set: { ...stored, weight: 100, updatedAt: 10 } }, // stale edit
        { op: 'delete', id: 'a', updatedAt: 20, set: stored }, // stale delete of the same set
        { op: 'upsert', set: { ...gone, deleted: false, updatedAt: 30 } }, // stale edit of a deleted set
      ],
      T2,
    );
    expect(result).toMatchObject({ changedIds: [], applied: 0, skipped: 3 });
    expect(result.current).toEqual([stored, gone]); // one entry per id, without syncedAt
    expect(gs.applyOps(records, [{ op: 'upsert', set: stored }], T2).current).toEqual([]);
    // If a later op in the same batch wins, the sheet's old version is not echoed back.
    const mixed = gs.applyOps(records, [{ op: 'upsert', set: { ...stored, updatedAt: 10 } }, { op: 'upsert', set: { ...stored, updatedAt: 9999 } }], T2);
    expect(mixed).toMatchObject({ applied: 1, current: [] });
  });

  it('lets any valid change replace a row whose stored updatedAt is unreadable', () => {
    const set = makeSet({ id: 'a', updatedAt: 10 });
    const records: Record<string, Rec> = { a: { ...set, updatedAt: Number.NaN, syncedAt: T1 } };
    expect(gs.applyOps(records, [{ op: 'upsert', set }], T2)).toMatchObject({ applied: 1, current: [] });
    expect(records.a.updatedAt).toBe(10);
    records.a = { ...set, updatedAt: Number.NaN, syncedAt: T1 };
    expect(gs.applyOps(records, [{ op: 'delete', id: 'a', updatedAt: 5, set }], T2).applied).toBe(1);
    expect(records.a).toMatchObject({ deleted: true, updatedAt: 5 });
  });
});

describe('Code.gs server stamps', () => {
  const at = (iso: string) => Date.parse(iso);

  it('stamps strictly after every stamp in the sheet, even in the same millisecond or with the clock set back', () => {
    expect(gs.nextSyncedAt({}, at(T1))).toBe(T1);
    const records = { a: { syncedAt: T1 }, b: { syncedAt: T2 }, c: { syncedAt: '' }, d: { syncedAt: 'garbage' } };
    expect(gs.nextSyncedAt(records, at(T2))).toBe('2026-01-06T10:00:00.001Z'); // same millisecond
    expect(gs.nextSyncedAt(records, at(T1))).toBe('2026-01-06T10:00:00.001Z'); // clock went back
    expect(gs.nextSyncedAt(records, at('2026-02-01T00:00:00.000Z'))).toBe('2026-02-01T00:00:00.000Z');
  });

  it('a cursor handed out before a write never hides that write', () => {
    const records: Record<string, Rec> = {};
    const now = at(T1);
    gs.applyOps(records, [{ op: 'upsert', set: makeSet({ id: 'a' }) }], gs.nextSyncedAt(records, now));
    const cursor = gs.selectSince(records).cursor!;
    // A second batch lands within the same millisecond of the server clock.
    gs.applyOps(records, [{ op: 'upsert', set: makeSet({ id: 'b' }) }], gs.nextSyncedAt(records, now));
    expect(gs.selectSince(records, cursor).sets.map((s) => s.id)).toEqual(['b']);
  });

  it('backfills rows without a usable syncedAt so cursor pulls return them once', () => {
    const records: Record<string, Rec> = {
      ok: { ...makeSet({ id: 'ok' }), syncedAt: T1 },
      blank: { ...makeSet({ id: 'blank' }), syncedAt: '' },
      odd: { ...makeSet({ id: 'odd' }), syncedAt: '05/01/2026' },
    };
    expect(gs.selectSince(records, T1).sets).toEqual([]); // the problem: never pulled
    const stamp = gs.nextSyncedAt(records, at(T2));
    expect(gs.backfillSyncedAt(records, stamp).sort()).toEqual(['blank', 'odd']);
    expect(records.ok.syncedAt).toBe(T1);
    expect(gs.selectSince(records, T1).sets.map((s) => s.id).sort()).toEqual(['blank', 'odd']);
    expect(gs.backfillSyncedAt(records, stamp)).toEqual([]);
    expect(gs.selectSince(records, stamp).sets).toEqual([]);
  });

  it('never throws on timestamps a Date cannot represent', () => {
    expect(gs.toIso(1e300)).toBe('');
    expect(gs.toIso(Number.NaN)).toBe('');
    expect(gs.toIso('5')).toBe('');
    expect(gs.toIso(0)).toBe('1970-01-01T00:00:00.000Z');
  });

  it('groups changed rows into runs of adjacent rows', () => {
    expect(gs.contiguousRuns([9, 3, 4, 5, 11, 10])).toEqual([
      { start: 3, count: 3 },
      { start: 9, count: 3 },
    ]);
    expect(gs.contiguousRuns([])).toEqual([]);
  });
});

describe('Code.gs selectSince', () => {
  const records: Record<string, Rec> = {
    a: { ...makeSet({ id: 'a' }), syncedAt: T1 },
    b: { ...makeSet({ id: 'b', deleted: true }), syncedAt: T2 },
  };
  it('returns everything without a cursor and only newer rows with one', () => {
    const all = gs.selectSince(records);
    expect(all.sets.map((s) => s.id)).toEqual(['a', 'b']);
    expect(all.cursor).toBe(T2);
    expect(all.sets[0]).not.toHaveProperty('syncedAt');
    const newer = gs.selectSince(records, T1);
    expect(newer.sets.map((s) => s.id)).toEqual(['b']);
    expect(gs.selectSince(records, T2)).toEqual({ sets: [], cursor: T2 });
    expect(gs.selectSince({})).toEqual({ sets: [], cursor: null });
  });
});

describe('Code.gs row mapping', () => {
  it('round-trips a set through a sheet row into something the client accepts', () => {
    const col = gs.columnMap(gs.HEADERS);
    const set = makeSet({ id: 'a', date: '2026-01-05', weight: 62.5, rir: 0, note: '=lbs', createdAt: 1767607200123, updatedAt: 1767607300456 });
    const row = gs.recordToRow({ ...set, syncedAt: T1 }, col, gs.HEADERS.length, null);
    expect(row.slice(0, 4)).toEqual(['2026-01-05', 'mon', set.exercise, 1]); // date first, readable
    expect(row[col.weight]).toBe(62.5);
    expect(row[col.deleted]).toBe('');
    expect(row[col.updatedAt]).toBe(new Date(set.updatedAt).toISOString());
    const back = gs.rowToRecord(row, col);
    expect(back.syncedAt).toBe(T1);
    expect(parseRemoteSet(back)).toEqual(set);
  });

  it('maps tombstones, blank optionals and reordered / extra columns', () => {
    const header = ['id', 'my notes', ...gs.HEADERS.filter((h) => h !== 'id')];
    const col = gs.columnMap(header);
    const set = makeSet({ id: 'a', deleted: true });
    const base = new Array(header.length).fill('');
    base[1] = 'keep me';
    const row = gs.recordToRow({ ...set, syncedAt: T1 }, col, header.length, base);
    expect(row[0]).toBe('a');
    expect(row[1]).toBe('keep me');
    expect(row[col.deleted]).toBe(true);
    const back = gs.rowToRecord(row, col);
    expect(back).not.toHaveProperty('rir');
    expect(back).not.toHaveProperty('note');
    expect(parseRemoteSet(back)).toEqual(set);
  });
});
