/** The only host the sync token is ever sent to: Apps Script web apps live on it. */
export const SYNC_HOST = 'script.google.com';

/**
 * Why `raw` cannot be used as the sync endpoint, or null when it can. The token is a secret, so
 * it only goes over HTTPS to Google's Apps Script host: a typo or a pasted look-alike URL must
 * not be able to send it anywhere else.
 */
export function syncUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'The Apps Script URL is not a valid URL';
  }
  if (url.protocol !== 'https:') return 'The Apps Script URL must start with https://';
  if (url.hostname !== SYNC_HOST || url.port !== '' || url.username !== '' || url.password !== '') {
    return `The Apps Script URL must be on https://${SYNC_HOST}/`;
  }
  return null;
}
