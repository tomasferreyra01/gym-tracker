import type { AccountState } from './accountService';

/** What the app shows first: the app itself, a wait while the stored session is read, or sign-in. */
export type GateDecision = 'open' | 'loading' | 'sign-in';

/**
 * Sign-in is mandatory only when this build has accounts. It is decided from the locally known
 * session, never from a network round-trip: a stored session (even one whose refresh is pending
 * offline) keeps the app open.
 */
export function gateDecision(state: AccountState): GateDecision {
  switch (state.status) {
    case 'unavailable':
    case 'session-pending':
    case 'signed-in':
      return 'open';
    case 'loading':
      return 'loading';
    case 'signed-out':
      return 'sign-in';
  }
}
