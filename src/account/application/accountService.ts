import { AuthError, type AccountUser, type AuthGateway } from './ports';

export type AccountState =
  /** this build has no backend: the app works, without accounts */
  | { status: 'unavailable' }
  /** the stored session has not been read yet */
  | { status: 'loading' }
  /**
   * A session is stored on this device but its refresh needs the network (offline with an expired
   * token). The person is still signed in as far as this device knows: the app stays usable and the
   * change listener reports the user once the refresh works.
   */
  | { status: 'session-pending' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: AccountUser };

export interface AccountDeps {
  /**
   * Runs after the session ended on this device (the composition root clears the account's local
   * data here). `confirmedUnsynced` is how many unsynced sets the user agreed to lose.
   */
  onSignedOut?: (confirmedUnsynced: number) => Promise<void>;
}

/** How long startup waits for the stored session to be read before letting a stored session through. */
export const START_TIMEOUT_MS = 4000;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^\d{6}$/;

/** Account session state and the email-code sign-in flow. The app stays usable while signed out. */
export function createAccountService(auth: AuthGateway, deps: AccountDeps = {}) {
  let state: AccountState = auth.available ? { status: 'loading' } : { status: 'unavailable' };
  const listeners = new Set<() => void>();
  let unsubscribe: (() => void) | null = null;

  /** Only a different user is news: token refreshes report the same one again and again. */
  function setUser(user: AccountUser | undefined) {
    const same = state.status === 'signed-in' ? user?.id === state.user.id : state.status === 'signed-out' && !user;
    if (same) return;
    state = user ? { status: 'signed-in', user } : { status: 'signed-out' };
    listeners.forEach((l) => l());
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Reads the stored session and starts following changes. */
    async start(): Promise<AccountState> {
      if (!auth.available || unsubscribe) return state;
      unsubscribe = auth.onChange((user, explicitSignOut) => {
        // While the stored session is still unknown or pending, "no user" is not a sign-out unless
        // the backend said so: otherwise an offline user with a stored session would be locked out.
        if (!user && !explicitSignOut && (state.status === 'loading' || state.status === 'session-pending')) return;
        setUser(user);
      });
      const pending = () => {
        if (state.status === 'loading') {
          state = { status: 'session-pending' };
          listeners.forEach((l) => l());
        }
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), START_TIMEOUT_MS);
      });
      const read = auth.currentUser();
      read.catch(() => undefined); // handled below, or after the timeout
      try {
        const result = await Promise.race([read, timeout]);
        if (result === 'timeout') {
          // Reading a session only waits on the network to refresh one that is stored, so a hang
          // means a session exists: let it through and apply whatever the read reports later.
          pending();
          void read.then(setUser, () => undefined);
        } else {
          setUser(result);
        }
      } catch {
        // Offline with an expired token: the session is still stored, only its refresh is pending.
        // A stored session exists (no session would not have thrown): keep the app open, not gated.
        pending();
      } finally {
        clearTimeout(timer);
      }
      return state;
    },
    stop() {
      unsubscribe?.();
      unsubscribe = null;
    },

    async requestCode(email: string): Promise<void> {
      const address = email.trim();
      if (!EMAIL.test(address)) throw new AuthError('Enter a valid email address.', 'invalid-email');
      await auth.requestCode(address);
    },

    async verifyCode(email: string, code: string): Promise<void> {
      const token = code.replace(/\s/g, '');
      if (!CODE.test(token)) throw new AuthError('Enter the 6-digit code from the email.', 'invalid-code');
      await auth.verifyCode(email.trim(), token);
      setUser(await auth.currentUser());
    },

    /** Ends the session first, then clears local account data: a sync can never refill what was just cleared. */
    async signOut(confirmedUnsynced = 0): Promise<void> {
      try {
        await auth.signOut();
      } catch (e) {
        // The server call can fail after the local session is already gone: that is signed out too.
        const gone = await auth.currentUser().then((u) => !u, () => false);
        if (!gone) throw e;
      }
      setUser(undefined);
      await deps.onSignedOut?.(confirmedUnsynced);
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
