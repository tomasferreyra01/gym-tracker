export interface AccountUser {
  id: string;
  email: string;
}

export type AuthErrorKind =
  /** the code is wrong, expired or was already used */
  | 'invalid-code'
  | 'invalid-email'
  | 'rate-limited'
  | 'signups-disabled'
  | 'network'
  /** this build has no Supabase project configured */
  | 'unavailable'
  | 'unknown';

/** A sign-in failure. `message` is written for the person using the app. */
export class AuthError extends Error {
  constructor(
    message: string,
    readonly kind: AuthErrorKind,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/** Where accounts live. Sign-in is an emailed one-time code typed into the app (never a link). */
export interface AuthGateway {
  /** False when the build has no backend configured; every other method then rejects. */
  readonly available: boolean;
  /** Emails a one-time code, creating the account the first time the address is used. */
  requestCode(email: string): Promise<void>;
  /** Exchanges the code for a session kept on this device. */
  verifyCode(email: string, code: string): Promise<void>;
  /** Ends the session on this device only (other devices stay signed in). */
  signOut(): Promise<void>;
  /** The signed-in user, undefined when there is none. Rejects when that cannot be told (offline refresh). */
  currentUser(): Promise<AccountUser | undefined>;
  /**
   * Called whenever the signed-in user changes (sign-in, sign-out, session lost). `explicitSignOut`
   * is true only when the backend said the session ended; a missing user without it may just be a
   * session that could not be loaded (offline refresh) and must not sign anyone out. Returns an unsubscribe.
   */
  onChange(listener: (user: AccountUser | undefined, explicitSignOut?: boolean) => void): () => void;
}
