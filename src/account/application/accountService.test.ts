import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountService, START_TIMEOUT_MS } from './accountService';
import { AuthError, type AccountUser, type AuthGateway } from './ports';

const ANA: AccountUser = { id: 'u1', email: 'ana@example.com' };

function createFakeAuth(initial?: AccountUser) {
  let user = initial;
  const listeners = new Set<(u: AccountUser | undefined, explicitSignOut?: boolean) => void>();
  const emit = (explicit?: boolean) => listeners.forEach((l) => l(user, explicit));
  const auth = {
    available: true,
    sent: [] as string[],
    verified: [] as { email: string; code: string }[],
    failNext: null as Error | null,
    currentUserFails: false,
    emit,
    setUser(next?: AccountUser, explicit?: boolean) {
      user = next;
      emit(explicit);
    },
    async requestCode(email: string) {
      if (auth.failNext) throw auth.failNext;
      auth.sent.push(email);
    },
    async verifyCode(email: string, code: string) {
      if (auth.failNext) throw auth.failNext;
      auth.verified.push({ email, code });
      user = { id: 'u1', email };
    },
    async signOut() {
      user = undefined;
    },
    async currentUser() {
      if (auth.currentUserFails) throw new AuthError('offline', 'network');
      return user;
    },
    onChange(listener: (u: AccountUser | undefined, explicitSignOut?: boolean) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return auth satisfies AuthGateway;
}

describe('account state', () => {
  it('reports unavailable without a backend and never touches the gateway', async () => {
    const auth = { ...createFakeAuth(), available: false };
    const account = createAccountService(auth);
    expect(await account.start()).toEqual({ status: 'unavailable' });
  });

  it('restores a stored session on start and follows later changes', async () => {
    const auth = createFakeAuth(ANA);
    const account = createAccountService(auth);
    expect(account.getState()).toEqual({ status: 'loading' });
    expect(await account.start()).toEqual({ status: 'signed-in', user: ANA });

    auth.setUser(undefined);
    expect(account.getState()).toEqual({ status: 'signed-out' });
  });

  it('is signed out when there is no stored session', async () => {
    expect(await createAccountService(createFakeAuth()).start()).toEqual({ status: 'signed-out' });
  });

  it('reports a pending session when it cannot be read yet (offline refresh) and picks the user up later', async () => {
    const auth = createFakeAuth(ANA);
    auth.currentUserFails = true;
    const account = createAccountService(auth);
    expect(await account.start()).toEqual({ status: 'session-pending' });
    auth.setUser(ANA);
    expect(account.getState()).toEqual({ status: 'signed-in', user: ANA });
  });

  it('stays open on a user-less event while the session is pending, and signs out only on an explicit one', async () => {
    const auth = createFakeAuth(ANA);
    auth.currentUserFails = true;
    const account = createAccountService(auth);
    await account.start();
    auth.setUser(undefined); // e.g. INITIAL_SESSION with null after a failed offline refresh
    expect(account.getState()).toEqual({ status: 'session-pending' });
    auth.setUser(undefined, true);
    expect(account.getState()).toEqual({ status: 'signed-out' });
  });

  describe('startup timeout', () => {
    afterEach(() => vi.useRealTimers());

    function hangingAuth() {
      const auth = createFakeAuth(ANA);
      let resolve!: (u: AccountUser | undefined) => void;
      auth.currentUser = () => new Promise((r) => (resolve = r));
      return { auth, resolve: (u?: AccountUser) => resolve(u) };
    }

    it('lets a stored session through when reading it hangs, then applies the late result', async () => {
      vi.useFakeTimers();
      const { auth, resolve } = hangingAuth();
      const account = createAccountService(auth);
      const started = account.start();
      await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS - 1);
      expect(account.getState()).toEqual({ status: 'loading' });
      await vi.advanceTimersByTimeAsync(1);
      expect(await started).toEqual({ status: 'session-pending' });
      resolve(ANA);
      await vi.advanceTimersByTimeAsync(0);
      expect(account.getState()).toEqual({ status: 'signed-in', user: ANA });
    });

    it('does not time out when the session is read in time', async () => {
      vi.useFakeTimers();
      const account = createAccountService(createFakeAuth(ANA));
      expect(await account.start()).toEqual({ status: 'signed-in', user: ANA });
      await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS * 2);
      expect(account.getState()).toEqual({ status: 'signed-in', user: ANA });
    });
  });

  it('notifies only when the user actually changes, not on every token refresh', async () => {
    const auth = createFakeAuth(ANA);
    const account = createAccountService(auth);
    await account.start();
    const listener = vi.fn();
    account.subscribe(listener);
    auth.emit();
    auth.emit();
    expect(listener).not.toHaveBeenCalled();
    auth.setUser({ id: 'u2', email: 'bo@example.com' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops following changes after stop()', async () => {
    const auth = createFakeAuth();
    const account = createAccountService(auth);
    await account.start();
    account.stop();
    auth.setUser(ANA);
    expect(account.getState()).toEqual({ status: 'signed-out' });
  });
});

describe('sign-in with an emailed code', () => {
  it('validates the email before asking the server and trims it', async () => {
    const auth = createFakeAuth();
    const account = createAccountService(auth);
    await expect(account.requestCode('not an email')).rejects.toMatchObject({ kind: 'invalid-email' });
    await account.requestCode('  ana@example.com ');
    expect(auth.sent).toEqual(['ana@example.com']);
  });

  it('accepts exactly 6 digits (spaces ignored) and signs in', async () => {
    const auth = createFakeAuth();
    const account = createAccountService(auth);
    await account.start();
    for (const bad of ['', '12345', '1234567', 'abc123', '12 34a']) {
      await expect(account.verifyCode('ana@example.com', bad)).rejects.toMatchObject({ kind: 'invalid-code' });
    }
    expect(auth.verified).toEqual([]);

    await account.verifyCode('ana@example.com', ' 123 456 ');
    expect(auth.verified).toEqual([{ email: 'ana@example.com', code: '123456' }]);
    expect(account.getState()).toEqual({ status: 'signed-in', user: ANA });
  });

  it('passes gateway failures on unchanged and stays signed out', async () => {
    const auth = createFakeAuth();
    const account = createAccountService(auth);
    await account.start();
    auth.failNext = new AuthError('That code is wrong or has expired.', 'invalid-code');
    await expect(account.verifyCode('ana@example.com', '123456')).rejects.toThrow('wrong or has expired');
    expect(account.getState()).toEqual({ status: 'signed-out' });
  });
});

describe('sign-out', () => {
  it('ends the session before clearing local account data', async () => {
    const order: string[] = [];
    const auth = createFakeAuth(ANA);
    const original = auth.signOut;
    auth.signOut = async () => {
      order.push('session');
      await original();
    };
    const account = createAccountService(auth, { onSignedOut: async () => void order.push('local data') });
    await account.start();
    await account.signOut();
    expect(order).toEqual(['session', 'local data']);
    expect(account.getState()).toEqual({ status: 'signed-out' });
  });

  it('passes the number of unsynced sets the user confirmed losing', async () => {
    const onSignedOut = vi.fn(async (_confirmed: number) => undefined);
    const account = createAccountService(createFakeAuth(ANA), { onSignedOut });
    await account.start();
    await account.signOut(3);
    expect(onSignedOut).toHaveBeenCalledWith(3);
  });

  it('still clears local data when the server call failed but the local session is already gone', async () => {
    const auth = createFakeAuth(ANA);
    auth.signOut = async () => {
      auth.setUser(undefined);
      throw new AuthError('Could not reach the server.', 'network');
    };
    const onSignedOut = vi.fn(async (_confirmed: number) => undefined);
    const account = createAccountService(auth, { onSignedOut });
    await account.start();
    await account.signOut();
    expect(onSignedOut).toHaveBeenCalledOnce();
    expect(account.getState()).toEqual({ status: 'signed-out' });
  });

  it('keeps local data when the session could not be ended', async () => {
    const auth = createFakeAuth(ANA);
    auth.signOut = async () => {
      throw new AuthError('Could not reach the server.', 'network');
    };
    const onSignedOut = vi.fn(async () => undefined);
    const account = createAccountService(auth, { onSignedOut });
    await account.start();
    await expect(account.signOut()).rejects.toThrow('Could not reach');
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(account.getState()).toEqual({ status: 'signed-in', user: ANA });
  });
});
