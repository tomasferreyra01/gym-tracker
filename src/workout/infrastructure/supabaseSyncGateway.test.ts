import { describe, expect, it } from 'vitest';
import { SyncError, type SyncOp } from '../application/ports';
import { makeSet } from '../domain/testUtils';
import { createSupabaseSyncGateway, unavailableSyncGateway, type RpcClient, type SessionRefresher } from './supabaseSyncGateway';

type Reply = { data: unknown; error: { message?: string; code?: string } | null; status: number };

function createFakeClient() {
  const client = {
    calls: [] as { fn: string; args: Record<string, unknown> | undefined }[],
    reply: { data: null, error: null, status: 200 } as Reply,
    /** replies handed out first, one per call, before falling back to `reply` */
    queue: [] as Reply[],
    throwNext: null as unknown,
    async rpc(fn: string, args?: Record<string, unknown>) {
      client.calls.push({ fn, args });
      if (client.throwNext) throw client.throwNext;
      return client.queue.shift() ?? client.reply;
    },
  };
  return client satisfies RpcClient;
}

const set = makeSet({ id: 'a', updatedAt: 10 });
const upsert: SyncOp = { op: 'upsert', set };

/** A row as `sets_to_json` returns it. */
const row = (over: Record<string, unknown> = {}) => ({ ...makeSet({ id: 'r1', updatedAt: 20 }), ...over });

describe('push', () => {
  it('sends the ops to push_sets unchanged and maps rejected / current', async () => {
    const client = createFakeClient();
    const del: SyncOp = { op: 'delete', id: 'b', updatedAt: 30, set: makeSet({ id: 'b', deleted: true, updatedAt: 30 }) };
    client.reply = {
      status: 200,
      error: null,
      data: { applied: 1, skipped: 1, rejected: [{ id: 'bad', reason: 'weight' }], current: [row({ id: 'a', weight: 140 }), { id: 'broken' }] },
    };
    const result = await createSupabaseSyncGateway(client).push([upsert, del]);
    expect(client.calls).toEqual([{ fn: 'push_sets', args: { ops: [upsert, del] } }]);
    expect(result.rejected).toEqual([{ id: 'bad', reason: 'weight' }]);
    expect(result.current).toEqual([expect.objectContaining({ id: 'a', weight: 140 })]); // the invalid one is dropped
  });

  it('answers empty lists when the server has nothing to report', async () => {
    const client = createFakeClient();
    client.reply = { status: 200, error: null, data: { applied: 1, skipped: 0, rejected: [], current: [] } };
    expect(await createSupabaseSyncGateway(client).push([upsert])).toEqual({ current: [], rejected: [] });
  });

  it.each([[null], ['ok'], [[]], [{}], [{ rejected: [], current: [] }]])('does not take %j as a confirmation', async (data) => {
    const client = createFakeClient();
    client.reply = { status: 200, error: null, data };
    await expect(createSupabaseSyncGateway(client).push([upsert])).rejects.toMatchObject({ permanent: false, message: 'El servidor no confirmó la sincronización' });
  });
});

describe('pull', () => {
  it('sends the cursor as a number, never as text', async () => {
    const client = createFakeClient();
    client.reply = { status: 200, error: null, data: { sets: [], cursor: '41' } };
    await createSupabaseSyncGateway(client).pull('41');
    expect(client.calls[0]).toEqual({ fn: 'pull_sets', args: { since: 41 } });
    expect(typeof client.calls[0].args!.since).toBe('number');
  });

  it.each([[undefined], [''], ['abc'], ['-3'], ['1.5']])('omits the cursor when there is none or it is unusable (%j)', async (since) => {
    const client = createFakeClient();
    client.reply = { status: 200, error: null, data: { sets: [], cursor: null } };
    await createSupabaseSyncGateway(client).pull(since);
    expect(client.calls[0]).toEqual({ fn: 'pull_sets', args: {} });
  });

  it('maps the rows and the cursor, and counts rows that are not valid sets as dropped', async () => {
    const client = createFakeClient();
    client.reply = {
      status: 200,
      error: null,
      data: { sets: [row({ id: 'r1' }), row({ id: 'r2', deleted: true }), { id: 'x', date: 'nope' }, null], cursor: '99' },
    };
    const result = await createSupabaseSyncGateway(client).pull();
    expect(result.sets.map((s) => s.id)).toEqual(['r1', 'r2']);
    expect(result.sets[1].deleted).toBe(true);
    expect(result).toMatchObject({ cursor: '99', dropped: 2 });
  });

  it('leaves the cursor out when the server has none yet (an empty account)', async () => {
    const client = createFakeClient();
    client.reply = { status: 200, error: null, data: { sets: [], cursor: null } };
    expect(await createSupabaseSyncGateway(client).pull()).toEqual({ sets: [], dropped: 0 });
  });

  it('refuses a reply that is not a pull result', async () => {
    const client = createFakeClient();
    client.reply = { status: 200, error: null, data: { cursor: '1' } };
    await expect(createSupabaseSyncGateway(client).pull()).rejects.toThrow('no confirmó');
  });
});

describe('ping', () => {
  it('makes a cheap authenticated call that moves no data', async () => {
    const client = createFakeClient();
    client.reply = { status: 200, error: null, data: { sets: [], cursor: null } };
    await createSupabaseSyncGateway(client).ping();
    expect(client.calls).toEqual([{ fn: 'pull_sets', args: { since: Number.MAX_SAFE_INTEGER } }]);
  });

  it('fails when the session is rejected', async () => {
    const client = createFakeClient();
    client.reply = { status: 401, error: { message: 'permission denied', code: '42501' }, data: null };
    await expect(createSupabaseSyncGateway(client).ping()).rejects.toMatchObject({ permanent: true });
  });
});

describe('errors', () => {
  const failing = async (reply: Partial<Reply>) => {
    const client = createFakeClient();
    client.reply = { data: null, error: { message: 'boom' }, status: 400, ...reply };
    const gateway = createSupabaseSyncGateway(client);
    return Promise.all([gateway.push([upsert]).catch((e: unknown) => e), gateway.pull().catch((e: unknown) => e)]);
  };

  it.each([
    ['HTTP 401', { status: 401, error: { message: 'JWT expired', code: 'PGRST301' } }],
    ['no session (28000)', { status: 403, error: { message: 'not authenticated', code: '28000' } }],
    ['bad JWT code', { status: 400, error: { message: 'x', code: 'PGRST301' } }],
    ['anonymous caller', { status: 401, error: { message: 'permission denied for function push_sets', code: '42501' } }],
  ])('treats %s as a permanent "sign in again"', async (_name, reply) => {
    for (const error of await failing(reply)) {
      expect(error).toBeInstanceOf(SyncError);
      expect(error).toMatchObject({ permanent: true, message: 'Iniciá sesión de nuevo para seguir sincronizando' });
    }
  });

  it.each([
    ['no answer', { status: 0, error: { message: 'FetchError: Failed to fetch', code: '' } }, 'Error de red (FetchError: Failed to fetch)'],
    ['a server failure', { status: 503, error: { message: 'down' } }, 'El servidor de sincronización respondió HTTP 503'],
    ['a timeout', { status: 408, error: { message: 'slow' } }, 'El servidor de sincronización respondió HTTP 408'],
    ['rate limiting', { status: 429, error: { message: 'slow down' } }, 'El servidor de sincronización respondió HTTP 429'],
  ])('treats %s as transient', async (_name, reply, message) => {
    for (const error of await failing(reply)) expect(error).toMatchObject({ name: 'SyncError', permanent: false, message });
  });

  it('treats other PostgREST refusals as permanent, with their message', async () => {
    for (const error of await failing({ status: 400, error: { message: 'too many ops in one request', code: '22023' } })) {
      expect(error).toMatchObject({ permanent: true, message: 'too many ops in one request' });
    }
    for (const error of await failing({ status: 404, error: { message: 'Could not find the function public.push_sets', code: 'PGRST202' } })) {
      expect(error).toMatchObject({ permanent: true });
    }
  });

  it('treats a thrown request failure as transient', async () => {
    const client = createFakeClient();
    client.throwNext = new TypeError('Load failed');
    await expect(createSupabaseSyncGateway(client).pull()).rejects.toMatchObject({ permanent: false, message: 'Error de red (Load failed)' });
  });
});

describe('a rejected session', () => {
  const expired: Reply = { status: 401, error: { message: 'JWT expired', code: 'PGRST301' }, data: null };
  const ok: Reply = { status: 200, error: null, data: { sets: [], cursor: '5' } };

  function createFakeAuth(result: Awaited<ReturnType<SessionRefresher['refreshSession']>> | Error) {
    const auth = {
      refreshes: 0,
      async refreshSession() {
        auth.refreshes += 1;
        if (result instanceof Error) throw result;
        return result;
      },
    };
    return auth satisfies SessionRefresher;
  }
  const renewed = { data: { session: { access_token: 'new' } }, error: null };

  it('forces one refresh and retries the call once, so a refresh hiccup is not "sign in again"', async () => {
    const client = createFakeClient();
    client.queue = [expired, ok];
    const auth = createFakeAuth(renewed);
    expect(await createSupabaseSyncGateway(client, auth).pull('4')).toMatchObject({ cursor: '5' });
    expect(auth.refreshes).toBe(1);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[1]).toEqual(client.calls[0]);
  });

  it('is permanent only when the retry is rejected as well', async () => {
    const client = createFakeClient();
    client.reply = expired;
    const auth = createFakeAuth(renewed);
    await expect(createSupabaseSyncGateway(client, auth).pull()).rejects.toMatchObject({ permanent: true, message: 'Iniciá sesión de nuevo para seguir sincronizando' });
    expect(auth.refreshes).toBe(1);
    expect(client.calls).toHaveLength(2); // one retry, no loop
  });

  it('is permanent when the refresh itself says the session is invalid', async () => {
    const client = createFakeClient();
    client.reply = expired;
    for (const result of [
      { data: { session: null }, error: { name: 'AuthApiError', status: 400, message: 'Invalid Refresh Token' } },
      { data: { session: null }, error: null },
    ]) {
      await expect(createSupabaseSyncGateway(client, createFakeAuth(result)).push([upsert])).rejects.toMatchObject({ permanent: true });
    }
    expect(client.calls).toHaveLength(2); // never retried
  });

  it('is transient when the refresh cannot reach the server', async () => {
    const client = createFakeClient();
    client.reply = expired;
    const offline = { data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' } };
    for (const result of [offline, new TypeError('Load failed')]) {
      await expect(createSupabaseSyncGateway(client, createFakeAuth(result)).pull()).rejects.toMatchObject({ permanent: false });
    }
  });

  it('does not refresh for errors that are not about the session', async () => {
    const client = createFakeClient();
    client.reply = { status: 503, error: { message: 'down' }, data: null };
    const auth = createFakeAuth(renewed);
    await expect(createSupabaseSyncGateway(client, auth).pull()).rejects.toMatchObject({ permanent: false });
    expect(auth.refreshes).toBe(0);
  });
});

describe('without a Supabase project', () => {
  it('refuses every call permanently', async () => {
    for (const attempt of [unavailableSyncGateway.push([]), unavailableSyncGateway.pull(), unavailableSyncGateway.ping()]) {
      await expect(attempt).rejects.toMatchObject({ permanent: true, message: expect.stringContaining('no están disponibles') });
    }
  });
});
