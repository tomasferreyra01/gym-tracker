import { describe, expect, it } from 'vitest';
import source from '../../../apps-script/Code.gs?raw';
import { makeSet } from '../domain/testUtils';
import type { SetEntry } from '../domain/types';
import { parseRemoteSet } from './appsScriptGateway';

type Rec = SetEntry & { syncedAt?: string };
interface PureApi {
  HEADERS: string[];
  applyOps(records: Record<string, Rec>, ops: unknown[], syncedAt: string): { changedIds: string[]; applied: number; skipped: number };
  selectSince(records: Record<string, Rec>, since?: string): { sets: SetEntry[]; cursor: string | null };
  columnMap(header: unknown[]): Record<string, number>;
  rowToRecord(row: unknown[], col: Record<string, number>): Rec;
  recordToRow(record: Rec, col: Record<string, number>, width: number, base: unknown[] | null): unknown[];
}

/** Evaluates the real Apps Script file and exposes its pure functions (no Google services run). */
const gs = new Function(`${source}\nreturn { HEADERS, applyOps, selectSince, columnMap, rowToRecord, recordToRow };`)() as PureApi;

const T1 = '2026-01-05T10:00:00.000Z';
const T2 = '2026-01-06T10:00:00.000Z';

describe('Code.gs applyOps', () => {
  it('inserts, then updates only when updatedAt is newer (retries are idempotent)', () => {
    const records: Record<string, Rec> = {};
    const v1 = makeSet({ id: 'a', weight: 100, updatedAt: 10 });
    expect(gs.applyOps(records, [{ op: 'upsert', set: v1 }], T1)).toEqual({ changedIds: ['a'], applied: 1, skipped: 0 });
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

  it('skips unknown deletes and malformed ops', () => {
    const records: Record<string, Rec> = {};
    const result = gs.applyOps(records, [{ op: 'delete', id: 'ghost', updatedAt: 1 }, { op: 'upsert', set: { id: 'x' } }, { op: 'nope' }, null], T1);
    expect(result).toEqual({ changedIds: [], applied: 0, skipped: 4 });
    expect(records).toEqual({});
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
