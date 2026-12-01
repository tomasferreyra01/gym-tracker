import { describe, expect, it } from 'vitest';
import source from '../../../apps-script/Code.gs?raw';
import { makeSet } from '../domain/testUtils';
import type { SetEntry } from '../domain/types';
import { parseRemoteSet } from './appsScriptGateway';

type Rec = SetEntry & { syncedAt?: string };
interface ApplyResult {
  changedIds: string[];
  applied: number;
  skipped: number;
  rejected: { id: string; reason: string }[];
  current: SetEntry[];
}
interface PureApi {
  HEADERS: string[];
  applyOps(records: Record<string, Rec>, ops: unknown[], syncedAt: string, nowMs: number): ApplyResult;
  invalidField(set: unknown, nowMs: number): string;
  parseRequest(raw: unknown): { token: unknown; action: string; ops: unknown[]; since: string };
  verifyToken(expected: unknown, provided: unknown): void;
  answer(work: () => Record<string, unknown>): Record<string, unknown>;
  requestError(message: string): Error;
  nextSyncedAt(records: Record<string, Partial<Rec>>, nowMs: number): string;
  backfillSyncedAt(records: Record<string, Partial<Rec>>, syncedAt: string): string[];
  contiguousRuns(rowNumbers: number[]): { start: number; count: number }[];
  toIso(ms: unknown): string;
  selectSince(records: Record<string, Rec>, since?: string): { sets: SetEntry[]; cursor: string | null };
  columnMap(header: unknown[]): Record<string, number>;
  rowToRecord(row: unknown[], col: Record<string, number>): Rec;
  recordToRow(record: Rec, col: Record<string, number>, width: number, base: unknown[] | null): unknown[];
  keepFormulas(valuesRow: unknown[], formulasRow?: string[] | null): unknown[];
}

/** Evaluates the real Apps Script file and exposes its pure functions (no Google services run). */
const gs = new Function(`${source}\nreturn { HEADERS, applyOps, selectSince, columnMap, rowToRecord, recordToRow, keepFormulas, nextSyncedAt, backfillSyncedAt, contiguousRuns, toIso, invalidField, parseRequest, verifyToken, answer, requestError };`)() as PureApi;

/** "Now" on the server for validation: later than every timestamp used below. */
const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const apply = (records: Record<string, Rec>, ops: unknown[], syncedAt: string) => gs.applyOps(records, ops, syncedAt, NOW);

const T1 = '2026-01-05T10:00:00.000Z';
const T2 = '2026-01-06T10:00:00.000Z';

describe('Code.gs applyOps', () => {
  it('inserts, then updates only when updatedAt is newer (retries are idempotent)', () => {
    const records: Record<string, Rec> = {};
    const v1 = makeSet({ id: 'a', weight: 100, updatedAt: 10 });
    expect(apply(records, [{ op: 'upsert', set: v1 }], T1)).toEqual({ changedIds: ['a'], applied: 1, skipped: 0, rejected: [], current: [] });
    expect(apply(records, [{ op: 'upsert', set: v1 }], T2)).toMatchObject({ applied: 0, skipped: 1 });
    expect(apply(records, [{ op: 'upsert', set: { ...v1, weight: 80, updatedAt: 5 } }], T2).applied).toBe(0);
    expect(records.a).toMatchObject({ weight: 100, syncedAt: T1 });
    expect(apply(records, [{ op: 'upsert', set: { ...v1, weight: 120, updatedAt: 20 } }], T2).applied).toBe(1);
    expect(records.a).toMatchObject({ weight: 120, updatedAt: 20, syncedAt: T2 });
  });

  it('soft deletes keep the row as a tombstone and respect last-write-wins', () => {
    const set = makeSet({ id: 'a', updatedAt: 10 });
    const records: Record<string, Rec> = { a: { ...set, syncedAt: T1 } };
    expect(apply(records, [{ op: 'delete', id: 'a', updatedAt: 5 }], T2).applied).toBe(0); // stale delete
    expect(records.a.deleted).toBeUndefined();
    expect(apply(records, [{ op: 'delete', id: 'a', updatedAt: 30 }], T2).applied).toBe(1);
    expect(records.a).toMatchObject({ exercise: set.exercise, deleted: true, updatedAt: 30, syncedAt: T2 });
    // an older edit cannot resurrect it; a newer one can
    expect(apply(records, [{ op: 'upsert', set: { ...set, updatedAt: 20 } }], T2).applied).toBe(0);
    expect(apply(records, [{ op: 'upsert', set: { ...set, updatedAt: 40 } }], T2).applied).toBe(1);
    expect(records.a.deleted).toBe(false);
  });

  it('rejects malformed ops by name and skips deletes that carry no record for an unknown id', () => {
    const records: Record<string, Rec> = {};
    const result = apply(records, [{ op: 'delete', id: 'ghost', updatedAt: 1 }, { op: 'upsert', set: { id: 'x' } }, { op: 'nope' }, null], T1);
    expect(result).toEqual({
      changedIds: [],
      applied: 0,
      skipped: 1,
      rejected: [
        { id: 'x', reason: 'date' },
        { id: '', reason: 'op' },
        { id: '', reason: 'op' },
      ],
      current: [],
    });
    expect(records).toEqual({});
  });

  it('stores a tombstone row for a delete of a set the sheet has never seen', () => {
    // e.g. a new Sheet: the set was created and deleted before it was ever pushed here.
    const set = makeSet({ id: 'gone', updatedAt: 10 });
    const records: Record<string, Rec> = {};
    const result = apply(records, [{ op: 'delete', id: 'gone', updatedAt: 30, set: { ...set, deleted: true, updatedAt: 30 } }], T1);
    expect(result).toMatchObject({ changedIds: ['gone'], applied: 1, skipped: 0 });
    expect(records.gone).toEqual({ ...set, deleted: true, updatedAt: 30, syncedAt: T1 });
    // The tombstone is a complete row, so other devices accept it on pull.
    const pulled = gs.selectSince(records).sets[0];
    expect(parseRemoteSet(pulled)).toEqual({ ...set, deleted: true, updatedAt: 30 });
    // A record that belongs to another id is not accepted as the tombstone.
    expect(apply(records, [{ op: 'delete', id: 'other', updatedAt: 30, set }], T1).applied).toBe(0);
  });

  it('answers a stale change with the newer version the sheet holds, and nothing for an idempotent retry', () => {
    const stored = makeSet({ id: 'a', weight: 140, updatedAt: 9000 });
    const gone = makeSet({ id: 'b', updatedAt: 9000, deleted: true });
    const records: Record<string, Rec> = { a: { ...stored, syncedAt: T1 }, b: { ...gone, syncedAt: T1 } };
    const result = apply(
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
    expect(apply(records, [{ op: 'upsert', set: stored }], T2).current).toEqual([]);
    // If a later op in the same batch wins, the sheet's old version is not echoed back.
    const mixed = apply(records, [{ op: 'upsert', set: { ...stored, updatedAt: 10 } }, { op: 'upsert', set: { ...stored, updatedAt: 9999 } }], T2);
    expect(mixed).toMatchObject({ applied: 1, current: [] });
  });

  it('lets any valid change replace a row whose stored updatedAt is unreadable', () => {
    const set = makeSet({ id: 'a', updatedAt: 10 });
    const records: Record<string, Rec> = { a: { ...set, updatedAt: Number.NaN, syncedAt: T1 } };
    expect(apply(records, [{ op: 'upsert', set }], T2)).toMatchObject({ applied: 1, current: [] });
    expect(records.a.updatedAt).toBe(10);
    records.a = { ...set, updatedAt: Number.NaN, syncedAt: T1 };
    expect(apply(records, [{ op: 'delete', id: 'a', updatedAt: 5, set }], T2).applied).toBe(1);
    expect(records.a).toMatchObject({ deleted: true, updatedAt: 5 });
  });
});

describe('Code.gs validation (S1)', () => {
  const valid = makeSet({ id: 'ok-1', rir: 2, note: 'slow', createdAt: 1000, updatedAt: 2000 });

  it('accepts what the app produces, including optional fields left out or null', () => {
    expect(gs.invalidField(valid, NOW)).toBe('');
    expect(gs.invalidField(makeSet({ id: crypto.randomUUID() }), NOW)).toBe('');
    expect(gs.invalidField({ ...valid, rir: null, note: null, deleted: null }, NOW)).toBe('');
    expect(gs.invalidField({ ...valid, weight: 0, deleted: true }, NOW)).toBe('');
    // Protocol 3: any weekday, and routines of the user's own.
    expect(gs.invalidField({ ...valid, date: '2026-01-24', dayKey: 'sat', routineId: 'legs-2' }, NOW)).toBe('');
    expect(gs.invalidField({ ...valid, routineId: 'x'.repeat(40) }, NOW)).toBe('');
    // Protocol 4: a drop position from 0 to 20, or none at all.
    for (const drop of [undefined, null, 0, 1, 20]) expect(gs.invalidField({ ...valid, drop }, NOW)).toBe('');
  });

  it.each([
    ['id', { id: '=HYPERLINK("x")' }],
    ['id', { id: 'x'.repeat(65) }],
    ['id', { id: '' }],
    ['date', { date: '=1+1' }],
    ['date', { date: '05/01/2026' }],
    ['dayKey', { dayKey: 'someday' }],
    ['dayKey', { dayKey: undefined }],
    ['routineId', { routineId: undefined }],
    ['routineId', { routineId: '' }],
    ['routineId', { routineId: 'Push' }],
    ['routineId', { routineId: 'push day' }],
    ['routineId', { routineId: '=HYPERLINK("x")' }],
    ['routineId', { routineId: 'x'.repeat(41) }],
    ['routineId', { routineId: 5 }],
    ['exercise', { exercise: '   ' }],
    ['exercise', { exercise: 'x'.repeat(101) }],
    ['setNumber', { setNumber: '=1+1' }],
    ['setNumber', { setNumber: -1 }],
    ['drop', { drop: 1.5 }],
    ['drop', { drop: -1 }],
    ['drop', { drop: 21 }],
    ['drop', { drop: '1' }],
    ['drop', { drop: '=1+1' }],
    ['drop', { drop: Number.NaN }],
    ['side', { side: 'up' }],
    ['weight', { weight: '=IMPORTXML("http://evil.example","//a")' }],
    ['weight', { weight: Number.POSITIVE_INFINITY }],
    ['weight', { weight: 1e9 }],
    ['unit', { unit: 'stone' }],
    ['reps', { reps: '12' }],
    ['reps', { reps: Number.NaN }],
    ['rir', { rir: '=A1' }],
    ['rir', { rir: 99 }],
    ['note', { note: 'x'.repeat(501) }],
    ['note', { note: 5 }],
    ['deleted', { deleted: 'TRUE' }],
    ['createdAt', { createdAt: -1 }],
    ['updatedAt', { updatedAt: 8.7e15 }], // beyond what a Date can hold: used to throw RangeError
    ['updatedAt', { updatedAt: NOW + 2 * 24 * 3_600_000 }], // device clock days ahead
    ['updatedAt', { updatedAt: '2026-01-05' }],
  ])('refuses a set with a bad %s', (field, patch) => {
    expect(gs.invalidField({ ...valid, ...patch }, NOW)).toBe(field);
  });

  it('accepts a timestamp slightly ahead of the server clock', () => {
    expect(gs.invalidField({ ...valid, updatedAt: NOW + 3_600_000 }, NOW)).toBe('');
  });

  it('applies the valid ops of a batch and reports the invalid ones, so one bad record never blocks the rest', () => {
    const records: Record<string, Rec> = {};
    const poison = { ...makeSet({ id: 'poison' }), updatedAt: 9e15 };
    const formula = { ...makeSet({ id: 'formula' }), weight: '=1+1' };
    const good = makeSet({ id: 'good' });
    const result = apply(
      records,
      [
        { op: 'upsert', set: poison },
        { op: 'upsert', set: formula },
        { op: 'upsert', set: good },
        { op: 'delete', id: '=bad()', updatedAt: 5 },
        { op: 'delete', id: 'good', updatedAt: 9e15 },
      ],
      T1,
    );
    expect(result).toMatchObject({ changedIds: ['good'], applied: 1, skipped: 0 });
    expect(result.rejected).toEqual([
      { id: 'poison', reason: 'updatedAt' },
      { id: 'formula', reason: 'weight' },
      { id: '=bad()', reason: 'id' },
      { id: 'good', reason: 'updatedAt' },
    ]);
    expect(Object.keys(records)).toEqual(['good']);
  });

  it('stores only the known fields of a set', () => {
    const records: Record<string, Rec> = {};
    apply(records, [{ op: 'upsert', set: { ...valid, note: '', rir: null, extra: '=EVIL()', syncedAt: '1999', constructor: 1 } }], T1);
    const { rir: _rir, note: _note, ...plain } = valid;
    expect(records['ok-1']).toEqual({ ...plain, deleted: false, syncedAt: T1 });
  });

  it('treats ids such as __proto__ as plain keys', () => {
    const records = Object.create(null) as Record<string, Rec>;
    const set = makeSet({ id: '__proto__' });
    expect(apply(records, [{ op: 'upsert', set }], T1)).toMatchObject({ changedIds: ['__proto__'], applied: 1 });
    expect(Object.keys(records)).toEqual(['__proto__']);
    expect(gs.selectSince(records).sets.map((s) => s.id)).toEqual(['__proto__']);
    expect(Object.keys(gs.columnMap(['constructor', 'id']))).toEqual(['constructor', 'id']);
  });
});

describe('Code.gs request handling (S2, S3, S8)', () => {
  const TOKEN = 'k3Jx0q9ZpL7mWv2RtYb6NcA1'; // 24 characters

  it('parses the three actions and nothing else', () => {
    expect(gs.parseRequest(JSON.stringify({ token: 't', action: 'ping' }))).toEqual({ token: 't', action: 'ping', ops: [], since: '' });
    expect(gs.parseRequest(JSON.stringify({ token: 't', action: 'pull', since: T1 }))).toMatchObject({ action: 'pull', since: T1 });
    expect(gs.parseRequest(JSON.stringify({ token: 't', action: 'pull' })).since).toBe('');
    expect(gs.parseRequest(JSON.stringify({ token: 't', action: 'push', ops: [{ op: 'nope' }] })).ops).toHaveLength(1);
    // The previous client sent { token, ops } with no action, and pulled with GET.
    expect(() => gs.parseRequest(JSON.stringify({ token: 't', ops: [] }))).toThrow('unsupported request');
    expect(() => gs.parseRequest(JSON.stringify({ token: 't', action: 'drop' }))).toThrow('unsupported request');
    expect(() => gs.parseRequest(JSON.stringify({ token: 't', action: 'push', ops: 'x' }))).toThrow('ops must be a list');
    expect(() => gs.parseRequest(JSON.stringify({ token: 't', action: 'pull', since: '=NOW()' }))).toThrow('since');
    for (const raw of [undefined, '', 'not json', '[]', 'null', '"x"']) expect(() => gs.parseRequest(raw)).toThrow('bad request');
  });

  it('refuses oversized bodies before parsing them, and too many ops', () => {
    // Not valid JSON on purpose: a size error (not a parse error) proves nothing was parsed.
    expect(() => gs.parseRequest('x'.repeat(200_001))).toThrow('payload too large');
    expect(() => gs.parseRequest('x'.repeat(200_000))).toThrow('not JSON');
    const ops = (n: number) => JSON.stringify({ token: 't', action: 'push', ops: new Array(n).fill(0) });
    expect(gs.parseRequest(ops(500)).ops).toHaveLength(500);
    expect(() => gs.parseRequest(ops(501))).toThrow('too many ops');
  });

  it('fits a full batch of the app (50 sets with the longest allowed text) under the body limit', () => {
    const big = makeSet({ id: crypto.randomUUID(), exercise: 'é'.repeat(100), note: 'ñ'.repeat(500), rir: 4 });
    const body = JSON.stringify({ token: 'x'.repeat(64), action: 'push', ops: new Array(50).fill({ op: 'delete', id: big.id, updatedAt: big.updatedAt, set: big }) });
    expect(body.length).toBeLessThan(200_000);
  });

  it('accepts only the exact token, and only when the configured one is long enough', () => {
    expect(() => gs.verifyToken(TOKEN, TOKEN)).not.toThrow();
    expect(() => gs.verifyToken(TOKEN, TOKEN + 'x')).toThrow('unauthorized');
    expect(() => gs.verifyToken(TOKEN, undefined)).toThrow('unauthorized');
    expect(() => gs.verifyToken(TOKEN, [TOKEN])).toThrow('unauthorized');
    expect(() => gs.verifyToken(null, 'x')).toThrow('SYNC_TOKEN script property is not set');
    expect(() => gs.verifyToken('', '')).toThrow('not set');
    // A short secret is refused even when the caller knows it.
    expect(() => gs.verifyToken('short-token-23-chars-xx', 'short-token-23-chars-xx')).toThrow('at least 24 characters');
  });

  it('answers with the protocol version and flags the errors a retry cannot fix', () => {
    expect(gs.answer(() => ({ ok: true }))).toEqual({ ok: true, v: 4 });
    expect(gs.answer(() => gs.verifyToken(TOKEN, 'nope') as never)).toEqual({ ok: false, error: 'unauthorized', permanent: true, v: 4 });
    expect(gs.answer(() => gs.parseRequest('x'.repeat(200_001)) as never)).toMatchObject({ ok: false, error: 'payload too large', permanent: true });
    const transient = gs.answer(() => {
      throw new Error('Lock timeout');
    });
    expect(transient).toEqual({ ok: false, error: 'Lock timeout', v: 4 });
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
    apply(records, [{ op: 'upsert', set: makeSet({ id: 'a' }) }], gs.nextSyncedAt(records, now));
    const cursor = gs.selectSince(records).cursor!;
    // A second batch lands within the same millisecond of the server clock.
    apply(records, [{ op: 'upsert', set: makeSet({ id: 'b' }) }], gs.nextSyncedAt(records, now));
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
    expect(row.slice(0, 5)).toEqual(['2026-01-05', 'mon', 'push', set.exercise, 1]); // date first, readable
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

  it('round-trips a drop set: every segment its own row, the drop column empty for the main one', () => {
    const col = gs.columnMap(gs.HEADERS);
    expect(gs.HEADERS.indexOf('drop')).toBe(gs.HEADERS.indexOf('setNumber') + 1);
    const main = makeSet({ id: 'm', setNumber: 2, weight: 72.5, reps: 9, updatedAt: 10 });
    const drop = makeSet({ id: 'd', setNumber: 2, drop: 1, weight: 57.5, reps: 6, updatedAt: 11 });
    const records: Record<string, Rec> = {};
    expect(apply(records, [{ op: 'upsert', set: main }, { op: 'upsert', set: { ...drop, extra: 'x' } }, { op: 'upsert', set: { ...main, id: 'zero', drop: 0 } }], T1)).toMatchObject({ applied: 3, rejected: [] });
    expect(records.d.drop).toBe(1);
    expect('drop' in records.m).toBe(false);
    expect('drop' in records.zero).toBe(false); // 0 is a main segment: stored like one
    const rows = ['m', 'd'].map((id) => gs.recordToRow(records[id], col, gs.HEADERS.length, null));
    expect(rows.map((r) => [r[col.setNumber], r[col.drop]])).toEqual([[2, ''], [2, 1]]);
    expect(rows.map((r) => parseRemoteSet(gs.rowToRecord(r, col)))).toEqual([main, drop]);
    // A delete of the main segment arrives with one tombstone per segment.
    expect(apply(records, [{ op: 'delete', id: 'm', updatedAt: 20, set: main }, { op: 'delete', id: 'd', updatedAt: 21, set: drop }], T2).applied).toBe(2);
    expect(records.d).toMatchObject({ deleted: true, drop: 1, setNumber: 2 });
    // An out-of-range drop is refused by name and blocks nothing else.
    expect(apply(records, [{ op: 'upsert', set: { ...drop, id: 'bad', drop: 99 } }, { op: 'upsert', set: makeSet({ id: 'ok' }) }], T2)).toMatchObject({ applied: 1, rejected: [{ id: 'bad', reason: 'drop' }] });
  });

  it('reads a sheet from before protocol 4: rows without the drop column are main segments, and the column is appended', () => {
    const before = gs.HEADERS.filter((h) => h !== 'drop');
    const oldCol = gs.columnMap(before);
    const old = makeSet({ id: 'a', updatedAt: 10 });
    const oldRow = gs.recordToRow({ ...old, syncedAt: T1 }, oldCol, before.length, null);
    expect(oldRow).toHaveLength(before.length);
    const pulled = gs.rowToRecord(oldRow, oldCol);
    expect('drop' in pulled).toBe(false);
    expect(parseRemoteSet(pulled)).toEqual(old); // nothing to migrate, nothing sent again

    // The first push after the update appends the header; old rows keep an empty cell there.
    const after = [...before, 'drop'];
    const col = gs.columnMap(after);
    expect(parseRemoteSet(gs.rowToRecord([...oldRow, ''], col))).toEqual(old);
    const records: Record<string, Rec> = { a: pulled };
    const drop = makeSet({ id: 'a-drop', drop: 1, weight: 80, updatedAt: 11 });
    expect(apply(records, [{ op: 'upsert', set: drop }], T2)).toMatchObject({ applied: 1, rejected: [] });
    const row = gs.recordToRow(records['a-drop'], col, after.length, null);
    expect(row[col.drop]).toBe(1);
    expect(parseRemoteSet(gs.rowToRecord(row, col))).toEqual(drop);
    // A cell someone typed into: a zero is a main segment, text is passed on for the app to refuse.
    expect(parseRemoteSet(gs.rowToRecord([...oldRow, 0], col))).toEqual(old);
    expect(parseRemoteSet(gs.rowToRecord([...oldRow, '2'], col))).toMatchObject({ drop: 2 });
    expect(parseRemoteSet(gs.rowToRecord([...oldRow, 'second'], col))).toBeNull();
  });

  it('reads a sheet from before protocol 3 and fills the routine column appended at its right', () => {
    // An existing sheet has no routineId column: readTable appends the missing header at the end.
    const before = gs.HEADERS.filter((h) => h !== 'routineId');
    const oldCol = gs.columnMap(before);
    const { routineId: _routineId, ...old } = makeSet({ id: 'a', date: '2026-01-16', dayKey: 'fri', updatedAt: 10 });
    const oldRow = gs.recordToRow({ ...(old as SetEntry), syncedAt: T1 }, oldCol, before.length, null);
    expect(oldRow).toHaveLength(before.length);
    // A pull of that row carries no routine; the app derives it (Friday was Hamstring).
    const pulled = gs.rowToRecord(oldRow, oldCol);
    expect(pulled.routineId).toBe('');
    expect(parseRemoteSet(pulled)).toEqual({ ...old, routineId: 'hamstring' });

    // The migrated app pushes the set again (updatedAt + 1): the row is rewritten with the column.
    const after = [...before, 'routineId'];
    const col = gs.columnMap(after);
    const records: Record<string, Rec> = { a: pulled };
    const migrated = { ...old, routineId: 'hamstring', updatedAt: 11 } as SetEntry;
    expect(apply(records, [{ op: 'upsert', set: migrated }], T2)).toMatchObject({ applied: 1, rejected: [] });
    const row = gs.recordToRow(records.a, col, after.length, [...oldRow, '']);
    expect(row[col.routineId]).toBe('hamstring');
    expect(row[col.dayKey]).toBe('fri');
    expect(parseRemoteSet(gs.rowToRecord(row, col))).toEqual(migrated);
    // The same set migrated on a second device is the same record: a no-op, not a conflict.
    expect(apply(records, [{ op: 'upsert', set: migrated }], T2)).toMatchObject({ applied: 0, skipped: 1, current: [] });
    // A stale device still sending the old shape is refused, not stored without a routine.
    expect(apply(records, [{ op: 'upsert', set: { ...old, updatedAt: 99 } }], T2).rejected).toEqual([{ id: 'a', reason: 'routineId' }]);
  });

  it('rewrites a formula in a column of the owner as the formula, not as the value it showed', () => {
    // Regression: rows were rebuilt from getValues(), so "=F2*H2" in an extra column became 500.
    const header = [...gs.HEADERS, 'volume'];
    const col = gs.columnMap(header);
    const set = makeSet({ id: 'a', weight: 100, reps: 5 });
    const values = [...gs.recordToRow({ ...set, syncedAt: T1 }, col, header.length, null).slice(0, gs.HEADERS.length), 500];
    const formulas = [...gs.HEADERS.map(() => ''), '=F2*H2'];
    const base = gs.keepFormulas(values, formulas);
    const row = gs.recordToRow({ ...set, reps: 6, syncedAt: T1 }, col, header.length, base);
    expect(row[col.volume]).toBe('=F2*H2');
    expect(row[col.reps]).toBe(6);
    // Without formulas (no extra columns, or a read-only request) the values are used as they are.
    expect(gs.keepFormulas(values, null)).toBe(values);
  });
});
