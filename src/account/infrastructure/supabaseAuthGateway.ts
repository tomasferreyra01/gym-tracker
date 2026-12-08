import { AuthError, type AccountUser, type AuthGateway } from '../application/ports';

/** The slice of `SupabaseClient['auth']` this adapter uses, so tests can stand in for it. */
interface SessionLike {
  user: { id: string; email?: string };
}
export interface AuthClient {
  signInWithOtp(credentials: { email: string; options: { shouldCreateUser: boolean } }): Promise<{ error: unknown }>;
  verifyOtp(params: { email: string; token: string; type: 'email' }): Promise<{ error: unknown }>;
  signOut(options: { scope: 'local' }): Promise<{ error: unknown }>;
  getSession(): Promise<{ data: { session: SessionLike | null }; error: unknown }>;
  onAuthStateChange(callback: (event: string, session: SessionLike | null) => void): { data: { subscription: { unsubscribe(): void } } };
}

const toUser = (session: SessionLike | null | undefined): AccountUser | undefined =>
  session ? { id: session.user.id, email: session.user.email ?? '' } : undefined;

interface ErrorLike {
  name?: string;
  message?: string;
  status?: number;
  code?: string;
}

const NETWORK = new AuthError('No se pudo conectar con el servidor. Revisá tu conexión y probá de nuevo.', 'network');

/** supabase-js reports failures as values; this turns them into messages a person can act on. */
function toAuthError(raw: unknown, step: 'request' | 'verify'): AuthError {
  const e = (raw ?? {}) as ErrorLike;
  if (e.name === 'AuthRetryableFetchError' || e.status === 0) return NETWORK;
  if (e.code === 'over_email_send_rate_limit' || e.code === 'over_request_rate_limit' || e.status === 429) {
    return new AuthError('Demasiados intentos. Esperá un minuto y probá de nuevo.', 'rate-limited');
  }
  // Wrong, expired and already used codes all come back as an expired/invalid token.
  if (step === 'verify' && (e.code === 'otp_expired' || e.code === 'invalid_credentials' || e.status === 403)) {
    return new AuthError('Ese código es incorrecto o venció. Revisalo o pedí uno nuevo.', 'invalid-code');
  }
  if (e.code === 'signup_disabled' || e.code === 'otp_disabled') {
    return new AuthError('Por ahora no se aceptan cuentas nuevas.', 'signups-disabled');
  }
  if (e.code === 'email_address_invalid' || e.code === 'validation_failed') {
    return new AuthError('No se aceptó ese mail. Revisalo y probá de nuevo.', 'invalid-email');
  }
  return new AuthError(e.message || 'Algo salió mal. Probá de nuevo.', 'unknown');
}

/** Email one-time-code sign-in on Supabase Auth. */
export function createSupabaseAuthGateway(auth: AuthClient): AuthGateway {
  async function call(step: 'request' | 'verify', work: () => Promise<{ error: unknown }>): Promise<void> {
    let error: unknown;
    try {
      ({ error } = await work());
    } catch (e) {
      throw toAuthError(e, step);
    }
    if (error) throw toAuthError(error, step);
  }

  return {
    available: true,
    requestCode: (email) => call('request', () => auth.signInWithOtp({ email, options: { shouldCreateUser: true } })),
    verifyCode: (email, code) => call('verify', () => auth.verifyOtp({ email, token: code, type: 'email' })),
    async signOut() {
      // 'local': this device only. The default would also end the sessions on the user's other devices.
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw toAuthError(error, 'request');
    },
    async currentUser() {
      const { data, error } = await auth.getSession();
      // Offline with an expired token the stored session cannot be refreshed yet: that is not "signed
      // out". Any other failure (revoked refresh token, no session) is.
      if (error && !data.session) {
        const failure = toAuthError(error, 'request');
        if (failure.kind === 'network') throw failure;
      }
      return toUser(data.session);
    },
    onChange(listener) {
      const { data } = auth.onAuthStateChange((event, session) => {
        // supabase-js reports INITIAL_SESSION with no session when the stored one failed to load
        // (e.g. its refresh failed offline). That is not a sign-out: currentUser() decides at startup.
        if (event === 'INITIAL_SESSION' && !session) return;
        // Deferred: supabase-js holds its auth lock while it notifies, and calling it back from
        // inside the callback (as a sync run does) can deadlock.
        const user = toUser(session);
        const explicitSignOut = event === 'SIGNED_OUT';
        setTimeout(() => listener(user, explicitSignOut), 0);
      });
      return () => data.subscription.unsubscribe();
    },
  };
}

/** Stand-in when the build has no Supabase project: the app runs, accounts are off. */
export const unavailableAuthGateway: AuthGateway = (() => {
  const off = () => Promise.reject(new AuthError('Las cuentas no están disponibles en esta versión.', 'unavailable'));
  return { available: false, requestCode: off, verifyCode: off, signOut: off, currentUser: () => Promise.resolve(undefined), onChange: () => () => undefined };
})();
