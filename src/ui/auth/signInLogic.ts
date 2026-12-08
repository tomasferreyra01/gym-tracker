export const CODE_LENGTH = 6;
export const RESEND_COOLDOWN_SECONDS = 60;

/** Keeps digits only (paste and autofill bring spaces or dashes) and at most one code's worth. */
export function sanitizeCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, CODE_LENGTH);
}

/** The code is submitted by itself as soon as it is complete, unless a request is already running. */
export function shouldAutoSubmit(code: string, busy: boolean): boolean {
  return !busy && code.length === CODE_LENGTH;
}

/** Whole seconds left before a new code may be requested; 0 when it may be requested now. */
export function resendSecondsLeft(sentAt: number | null, now: number, cooldownSeconds = RESEND_COOLDOWN_SECONDS): number {
  if (sentAt === null) return 0;
  return Math.max(0, Math.ceil((sentAt + cooldownSeconds * 1000 - now) / 1000));
}

/**
 * Signing in as someone else replaces this device's data, so unsynced sets of the previous owner
 * need an explicit confirmation first. Returns that owner's email when confirmation is needed.
 */
export function discardOwnerToConfirm(unsynced: { count: number; ownerEmail?: string }, email: string): string | null {
  const { count, ownerEmail } = unsynced;
  if (!ownerEmail || count <= 0) return null;
  return ownerEmail.toLowerCase() === email.trim().toLowerCase() ? null : ownerEmail;
}
