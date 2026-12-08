import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseAuthGateway, unavailableAuthGateway, type AuthClient } from './supabaseAuthGateway';
import { createSupabaseClient } from './supabaseClient';

function createFakeClient() {
  let callback: ((event: string, session: { user: { id: string; email?: string } } | null) => void) | undefined;
  const unsubscribe = vi.fn();
  const client = {
    calls: [] as { fn: string; args: unknown[] }[],
    result: { error: null as unknown },
    session: null as { user: { id: string; email?: string } } | null,
    sessionError: null as unknown,
    throwNext: null as unknown,
    unsubscribe,
    emit: (event: string, session: { user: { id: string; email?: string } } | null) => callback?.(event, session),
    async signInWithOtp(...args: Parameters<AuthClient['signInWithOtp']>) {
      client.calls.push({ fn: 'signInWithOtp', args });
      return client.respond();
    },
    async verifyOtp(...args: Parameters<AuthClient['verifyOtp']>) {
      client.calls.push({ fn: 'verifyOtp', args });
      return client.respond();
    },
    async signOut(...args: Parameters<AuthClient['signOut']>) {
      client.calls.push({ fn: 'signOut', args });
      return client.respond();
    },
    respond() {
      if (client.throwNext) throw client.throwNext;
      return client.result;
    },
    async getSession() {
      return { data: { session: client.session }, error: client.sessionError };
    },
    onAuthStateChange(cb: typeof callback) {
      callback = cb;
      return { data: { subscription: { unsubscribe } } };
    },
  };
  return client satisfies AuthClient;
}

describe('requesting and verifying a code', () => {
  it('asks Supabase for an emailed code (creating the account) and verifies it as an email token', async () => {
    const client = createFakeClient();
    const auth = createSupabaseAuthGateway(client);
    await auth.requestCode('ana@example.com');
    await auth.verifyCode('ana@example.com', '123456');
    expect(client.calls).toEqual([
      { fn: 'signInWithOtp', args: [{ email: 'ana@example.com', options: { shouldCreateUser: true } }] },
      { fn: 'verifyOtp', args: [{ email: 'ana@example.com', token: '123456', type: 'email' }] },
    ]);
  });

  it.each([
    ['verify', { code: 'otp_expired', status: 403, message: 'Token has expired or is invalid' }, 'invalid-code', 'incorrecto o venció'],
    ['verify', { status: 403, message: 'x' }, 'invalid-code', 'incorrecto o venció'],
    ['request', { code: 'over_email_send_rate_limit', status: 429, message: 'x' }, 'rate-limited', 'Demasiados intentos'],
    ['verify', { code: 'over_request_rate_limit', status: 429, message: 'x' }, 'rate-limited', 'Demasiados intentos'],
    ['request', { code: 'otp_disabled', status: 422, message: 'Signups not allowed for otp' }, 'signups-disabled', 'no se aceptan cuentas nuevas'],
    ['request', { code: 'signup_disabled', status: 422, message: 'x' }, 'signups-disabled', 'no se aceptan cuentas nuevas'],
    ['request', { code: 'email_address_invalid', status: 400, message: 'x' }, 'invalid-email', 'No se aceptó ese mail'],
    ['request', { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }, 'network', 'No se pudo conectar'],
    ['request', { status: 500, message: 'Database error' }, 'unknown', 'Database error'],
  ] as const)('maps a %s failure %j to %s', async (step, error, kind, text) => {
    const client = createFakeClient();
    client.result = { error };
    const auth = createSupabaseAuthGateway(client);
    const attempt = step === 'verify' ? auth.verifyCode('a@b.co', '123456') : auth.requestCode('a@b.co');
    await expect(attempt).rejects.toMatchObject({ name: 'AuthError', kind, message: expect.stringContaining(text) });
  });

  it('does not treat a 403 on the request step as a wrong code', async () => {
    const client = createFakeClient();
    client.result = { error: { status: 403, message: 'Forbidden' } };
    await expect(createSupabaseAuthGateway(client).requestCode('a@b.co')).rejects.toMatchObject({ kind: 'unknown' });
  });

  it('maps a thrown network failure too', async () => {
    const client = createFakeClient();
    client.throwNext = { name: 'AuthRetryableFetchError', status: 0, message: 'offline' };
    await expect(createSupabaseAuthGateway(client).requestCode('a@b.co')).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('session', () => {
  it('signs out of this device only', async () => {
    const client = createFakeClient();
    await createSupabaseAuthGateway(client).signOut();
    expect(client.calls).toEqual([{ fn: 'signOut', args: [{ scope: 'local' }] }]);
  });

  it('reads the current user from the stored session', async () => {
    const client = createFakeClient();
    const auth = createSupabaseAuthGateway(client);
    expect(await auth.currentUser()).toBeUndefined();
    client.session = { user: { id: 'u1', email: 'ana@example.com' } };
    expect(await auth.currentUser()).toEqual({ id: 'u1', email: 'ana@example.com' });
    client.session = { user: { id: 'u2' } };
    expect(await auth.currentUser()).toEqual({ id: 'u2', email: '' });
  });

  it('tells a session that cannot be refreshed offline apart from having no session', async () => {
    const client = createFakeClient();
    const auth = createSupabaseAuthGateway(client);
    client.sessionError = { name: 'AuthRetryableFetchError', status: 0, message: 'offline' };
    await expect(auth.currentUser()).rejects.toMatchObject({ kind: 'network' });
    client.sessionError = { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found', message: 'Invalid Refresh Token' };
    expect(await auth.currentUser()).toBeUndefined();
  });

  describe('change notifications', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('reports users outside the auth callback and unsubscribes', () => {
      const client = createFakeClient();
      const seen: unknown[] = [];
      const off = createSupabaseAuthGateway(client).onChange((u) => seen.push(u));
      client.emit('SIGNED_IN', { user: { id: 'u1', email: 'ana@example.com' } });
      expect(seen).toEqual([]); // deferred: supabase-js is still holding its lock
      vi.runAllTimers();
      client.emit('SIGNED_OUT', null);
      vi.runAllTimers();
      expect(seen).toEqual([{ id: 'u1', email: 'ana@example.com' }, undefined]);
      off();
      expect(client.unsubscribe).toHaveBeenCalled();
    });

    it('ignores INITIAL_SESSION without a session (failed offline refresh) and flags only SIGNED_OUT as explicit', () => {
      const client = createFakeClient();
      const seen: [unknown, boolean | undefined][] = [];
      createSupabaseAuthGateway(client).onChange((u, explicit) => seen.push([u, explicit]));
      client.emit('INITIAL_SESSION', null);
      vi.runAllTimers();
      expect(seen).toEqual([]);
      client.emit('SIGNED_OUT', null);
      vi.runAllTimers();
      expect(seen).toEqual([[undefined, true]]);
    });
  });
});

describe('without a Supabase project', () => {
  it('has no client when the URL or key is missing or unusable', () => {
    expect(createSupabaseClient({})).toBeUndefined();
    expect(createSupabaseClient({ url: 'https://x.supabase.co' })).toBeUndefined();
    expect(createSupabaseClient({ url: ' ', publishableKey: 'k' })).toBeUndefined();
    expect(createSupabaseClient({ url: 'not a url', publishableKey: 'k' })).toBeUndefined();
    expect(createSupabaseClient({ url: 'https://x.supabase.co', publishableKey: 'sb_publishable_test' })).toBeDefined();
  });

  it('answers as unavailable', async () => {
    expect(unavailableAuthGateway.available).toBe(false);
    await expect(unavailableAuthGateway.requestCode('a@b.co')).rejects.toMatchObject({ kind: 'unavailable' });
    expect(await unavailableAuthGateway.currentUser()).toBeUndefined();
  });
});
