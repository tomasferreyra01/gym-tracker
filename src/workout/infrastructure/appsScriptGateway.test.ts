import { describe, expect, it } from 'vitest';
import { makeSet } from '../domain/testUtils';
import { SyncError } from '../application/ports';
import { createAppsScriptGateway, parseRemoteSet } from './appsScriptGateway';

const CONFIG = { url: 'https://script.google.com/macros/s/abc/exec', token: 's3cret' };

function fakeFetch(reply: { status?: number; body: string }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(reply.body, { status: reply.status ?? 200 });
  };
  return { calls, fetchFn };
}

describe('parseRemoteSet', () => {
  it('accepts a full record and keeps optional fields only when present', () => {
    const set = makeSet({ id: 'a', rir: 2, note: 'slow', deleted: true });
    expect(parseRemoteSet(set)).toEqual(set);
    const plain = makeSet({ id: 'b' });
    expect(parseRemoteSet({ ...plain, note: '', deleted: false })).toEqual(plain);
  });
  it('rejects malformed rows', () => {
    const set = makeSet({ id: 'a' });
    expect(parseRemoteSet(null)).toBeNull();
    expect(parseRemoteSet({ ...set, id: '' })).toBeNull();
    expect(parseRemoteSet({ ...set, date: '05/01/2026' })).toBeNull();
    expect(parseRemoteSet({ ...set, unit: 'stone' })).toBeNull();
    expect(parseRemoteSet({ ...set, weight: Number.NaN })).toBeNull();
    expect(parseRemoteSet({ ...set, updatedAt: '2026-01-05' })).toBeNull();
    expect(parseRemoteSet({ ...set, dayKey: 'someday' })).toBeNull();
    expect(parseRemoteSet({ ...set, routineId: 'Push Day' })).toBeNull();
    expect(parseRemoteSet({ ...set, routineId: '=A1' })).toBeNull();
    expect(parseRemoteSet({ ...set, routineId: 'x'.repeat(41) })).toBeNull();
    expect(parseRemoteSet({ ...set, routineId: 7 })).toBeNull();
  });
  it('keeps the weekday and routine of a current row, weekends and own routines included', () => {
    const set = makeSet({ id: 'a', date: '2026-01-24', dayKey: 'sat', routineId: 'legs-2' });
    expect(parseRemoteSet(set)).toEqual(set);
  });
  it('reads the drop position, and a row without one as a main segment', () => {
    const drop = makeSet({ id: 'd', setNumber: 2, drop: 1 });
    expect(parseRemoteSet(drop)).toEqual(drop);
    const main = makeSet({ id: 'm' });
    // Rows written before protocol 4 have no column; an empty cell arrives as '' or not at all.
    expect(parseRemoteSet(main)).toEqual(main);
    expect(parseRemoteSet({ ...main, drop: '' })).toEqual(main);
    expect(parseRemoteSet({ ...main, drop: null })).toEqual(main);
    expect(parseRemoteSet({ ...main, drop: 0 })).toEqual(main);
    expect(parseRemoteSet({ ...main, drop: 20 })).toMatchObject({ drop: 20 });
    for (const bad of [1.5, -1, 21, '2', 'x', true]) expect(parseRemoteSet({ ...main, drop: bad })).toBeNull();
  });
  it('gives a row written before protocol 3 the routine its day meant, and its real weekday', () => {
    const { routineId: _routineId, ...old } = makeSet({ id: 'a', date: '2026-01-16', dayKey: 'fri', updatedAt: 50 });
    // Friday was Hamstring, whatever the weekly order says today.
    expect(parseRemoteSet(old)).toEqual({ ...old, routineId: 'hamstring' });
    // The Sheet returns '' for the missing column.
    expect(parseRemoteSet({ ...old, routineId: '' })).toMatchObject({ dayKey: 'fri', routineId: 'hamstring', updatedAt: 50 });
    expect(['mon', 'tue', 'wed', 'thu', 'fri'].map((dayKey) => parseRemoteSet({ ...old, dayKey })!.routineId)).toEqual(['push', 'pull', 'squat', 'upper', 'hamstring']);
    // A Saturday session logged with Wednesday's template: the routine is Squat, the day Saturday.
    expect(parseRemoteSet({ ...old, date: '2026-01-17', dayKey: 'wed' })).toMatchObject({ dayKey: 'sat', routineId: 'squat' });
    // Nothing to derive a routine from.
    expect(parseRemoteSet({ ...old, dayKey: 'sat' })).toBeNull();
  });
});

const reply = (payload: Record<string, unknown>) => JSON.stringify({ v: 4, ...payload });
const sent = (call: { init?: RequestInit }) => JSON.parse(call.init!.body as string) as Record<string, unknown>;

describe('apps script gateway', () => {
  it('posts ops as text/plain with the token in the body and follows redirects', async () => {
    const { calls, fetchFn } = fakeFetch({ body: reply({ ok: true, applied: 1, skipped: 0, rejected: [], current: [] }) });
    const set = makeSet({ id: 'a' });
    expect(await createAppsScriptGateway(fetchFn).push(CONFIG, [{ op: 'upsert', set }])).toEqual({ current: [], rejected: [] });
    expect(calls[0].url).toBe(CONFIG.url);
    expect(calls[0].init).toMatchObject({
      method: 'POST',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    });
    expect(sent(calls[0])).toEqual({ token: 's3cret', action: 'push', ops: [{ op: 'upsert', set }] });
  });

  it('sends the drop position of a drop segment and nothing for a main one', async () => {
    const { calls, fetchFn } = fakeFetch({ body: reply({ ok: true, rejected: [], current: [] }) });
    await createAppsScriptGateway(fetchFn).push(CONFIG, [{ op: 'upsert', set: makeSet({ id: 'm' }) }, { op: 'upsert', set: makeSet({ id: 'd', drop: 2 }) }]);
    const ops = sent(calls[0]).ops as { set: Record<string, unknown> }[];
    expect('drop' in ops[0].set).toBe(false);
    expect(ops[1].set.drop).toBe(2);
  });

  it('returns the newer remote versions and the refused changes the server answered with', async () => {
    const newer = makeSet({ id: 'a', weight: 140, updatedAt: 9000 });
    const body = reply({ ok: true, applied: 0, skipped: 1, current: [newer, { id: 'broken' }], rejected: [{ id: 'b', reason: 'weight' }, { nope: 1 }] });
    const stale = makeSet({ id: 'a', updatedAt: 10 });
    expect(await createAppsScriptGateway(fakeFetch({ body }).fetchFn).push(CONFIG, [{ op: 'upsert', set: stale }])).toEqual({
      current: [newer],
      rejected: [{ id: 'b', reason: 'weight' }],
    });
  });

  it('pulls and pings with POST: the token and the cursor never appear in the URL', async () => {
    const set = makeSet({ id: 'a' });
    const { calls, fetchFn } = fakeFetch({ body: reply({ ok: true, sets: [set, { id: 'broken' }], cursor: '2026-01-05T10:00:00.000Z' }) });
    const gateway = createAppsScriptGateway(fetchFn);
    const result = await gateway.pull(CONFIG, '2026-01-01T00:00:00.000Z');
    expect(result).toEqual({ sets: [set], cursor: '2026-01-05T10:00:00.000Z', dropped: 1 });
    await gateway.pull(CONFIG);
    await gateway.ping(CONFIG);
    expect(calls.map((c) => c.url)).toEqual([CONFIG.url, CONFIG.url, CONFIG.url]);
    expect(calls.every((c) => c.init?.method === 'POST' && !c.url.includes('s3cret'))).toBe(true);
    expect(calls.map(sent)).toEqual([
      { token: 's3cret', action: 'pull', since: '2026-01-01T00:00:00.000Z' },
      { token: 's3cret', action: 'pull' },
      { token: 's3cret', action: 'ping' },
    ]);
  });

  it('rejects anything that is not an explicit ok', async () => {
    const gw = (body: string, status?: number) => createAppsScriptGateway(fakeFetch({ body, status }).fetchFn);
    await expect(gw(reply({ ok: false, error: 'unauthorized' })).ping(CONFIG)).rejects.toThrow('Token incorrecto');
    await expect(gw(reply({ ok: false, error: 'SYNC_TOKEN script property is not set' })).push(CONFIG, [])).rejects.toThrow('SYNC_TOKEN');
    await expect(gw('<html>Sign in</html>').pull(CONFIG)).rejects.toThrow('Respuesta inesperada');
    await expect(gw('{}', 500).push(CONFIG, [])).rejects.toThrow('HTTP 500');
    await expect(gw(reply({ applied: 1 })).push(CONFIG, [])).rejects.toThrow('no confirmó');
    await expect(createAppsScriptGateway(async () => Promise.reject(new TypeError('Load failed'))).ping(CONFIG)).rejects.toThrow('Error de red');
  });

  it('refuses a script that speaks another protocol version instead of treating its answer as data', async () => {
    // The previous Code.gs answers { ok: true, applied: 0 } to a POST it does not understand.
    const old = createAppsScriptGateway(fakeFetch({ body: '{"ok":true,"applied":0,"skipped":0}' }).fetchFn);
    await expect(old.pull(CONFIG)).rejects.toMatchObject({ permanent: true, message: expect.stringContaining('desactualizado') });
    await expect(old.ping(CONFIG)).rejects.toThrow('desactualizado');
    await expect(old.push(CONFIG, [])).rejects.toThrow('desactualizado');
  });

  it('never sends the token to a URL that is not https://script.google.com', async () => {
    const { calls, fetchFn } = fakeFetch({ body: reply({ ok: true }) });
    const gateway = createAppsScriptGateway(fetchFn);
    for (const url of ['not a url', 'http://script.google.com/macros/s/abc/exec', 'https://script.google.com.evil.example/exec', 'https://evil.example/exec']) {
      await expect(gateway.ping({ url, token: 'x' })).rejects.toMatchObject({ permanent: true });
      await expect(gateway.push({ url, token: 'x' }, [])).rejects.toBeInstanceOf(SyncError);
    }
    expect(calls).toEqual([]);
  });

  it('marks as permanent only the failures that retrying cannot fix', async () => {
    const failure = async (body: string, status?: number) =>
      createAppsScriptGateway(fakeFetch({ body, status }).fetchFn)
        .ping(CONFIG)
        .then(
          () => 'ok',
          (e: SyncError) => e.permanent,
        );
    expect(await failure(reply({ ok: false, error: 'unauthorized', permanent: true }))).toBe(true);
    expect(await failure(reply({ ok: false, error: 'SYNC_TOKEN must be at least 24 characters', permanent: true }))).toBe(true);
    expect(await failure('<html>Sign in</html>')).toBe(true);
    expect(await failure('{}', 404)).toBe(true);
    expect(await failure('{}', 403)).toBe(true);
    expect(await failure('{}', 503)).toBe(false);
    expect(await failure(reply({ ok: false, error: 'Lock timeout: another process was holding the lock for too long.' }))).toBe(false);
    const offline = createAppsScriptGateway(async () => Promise.reject(new TypeError('Load failed')));
    await expect(offline.ping(CONFIG)).rejects.toMatchObject({ permanent: false });
  });
});
