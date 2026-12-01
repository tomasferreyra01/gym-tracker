import { describe, expect, it } from 'vitest';
import { makeSet } from '../domain/testUtils';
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
  });
});

describe('apps script gateway', () => {
  it('posts ops as text/plain with the token in the body and follows redirects', async () => {
    const { calls, fetchFn } = fakeFetch({ body: '{"ok":true,"applied":1,"skipped":0}' });
    const set = makeSet({ id: 'a' });
    expect(await createAppsScriptGateway(fetchFn).push(CONFIG, [{ op: 'upsert', set }])).toEqual({ current: [] });
    expect(calls[0].url).toBe(CONFIG.url);
    expect(calls[0].init).toMatchObject({ method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
    expect(JSON.parse(calls[0].init!.body as string)).toEqual({ token: 's3cret', ops: [{ op: 'upsert', set }] });
  });

  it('returns the newer remote versions the server answered with for stale changes', async () => {
    const newer = makeSet({ id: 'a', weight: 140, updatedAt: 9000 });
    const { fetchFn } = fakeFetch({ body: JSON.stringify({ ok: true, applied: 0, skipped: 1, current: [newer, { id: 'broken' }] }) });
    const stale = makeSet({ id: 'a', updatedAt: 10 });
    expect(await createAppsScriptGateway(fetchFn).push(CONFIG, [{ op: 'upsert', set: stale }])).toEqual({ current: [newer] });
  });

  it('pulls with token and cursor in the query and drops invalid rows', async () => {
    const set = makeSet({ id: 'a' });
    const { calls, fetchFn } = fakeFetch({ body: JSON.stringify({ ok: true, sets: [set, { id: 'broken' }], cursor: '2026-01-05T10:00:00.000Z' }) });
    const result = await createAppsScriptGateway(fetchFn).pull(CONFIG, '2026-01-01T00:00:00.000Z');
    const url = new URL(calls[0].url);
    expect(url.searchParams.get('token')).toBe('s3cret');
    expect(url.searchParams.get('since')).toBe('2026-01-01T00:00:00.000Z');
    expect(result).toEqual({ sets: [set], cursor: '2026-01-05T10:00:00.000Z', dropped: 1 });
  });

  it('rejects anything that is not an explicit ok', async () => {
    const gw = (body: string, status?: number) => createAppsScriptGateway(fakeFetch({ body, status }).fetchFn);
    await expect(gw('{"ok":false,"error":"unauthorized"}').ping(CONFIG)).rejects.toThrow('Wrong token');
    await expect(gw('{"ok":false,"error":"SYNC_TOKEN script property is not set"}').push(CONFIG, [])).rejects.toThrow('SYNC_TOKEN');
    await expect(gw('<html>Sign in</html>').pull(CONFIG)).rejects.toThrow('Unexpected response');
    await expect(gw('{}', 500).push(CONFIG, [])).rejects.toThrow('HTTP 500');
    await expect(gw('{"applied":1}').push(CONFIG, [])).rejects.toThrow('not confirmed');
    await expect(createAppsScriptGateway(async () => Promise.reject(new TypeError('Load failed'))).ping(CONFIG)).rejects.toThrow('Network error');
    await expect(gw('{"ok":true}').ping({ url: 'not a url', token: 'x' })).rejects.toThrow('not a valid URL');
    await expect(gw('{"ok":true}').ping({ url: 'http://insecure.example/exec', token: 'x' })).rejects.toThrow('https://');
  });
});
