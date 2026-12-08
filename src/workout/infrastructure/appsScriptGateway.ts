import { SyncError, type PullResult, type PushResult, type SyncOp } from '../application/ports';
import { syncUrlProblem } from '../application/syncUrl';
import { parseRejected, parseSets } from './remoteSet';

export { parseRemoteSet } from './remoteSet';

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Where the Apps Script web app lives and the secret that unlocks it. */
export interface AppsScriptConfig {
  /** Apps Script web app URL (…/exec). */
  url: string;
  /** Shared secret; must match the SYNC_TOKEN script property. */
  token: string;
}

/**
 * The Sheet is addressed per call (URL + token), unlike the account-bound sync gateway. It is kept
 * as a backup/import source, not as the sync remote.
 */
export interface AppsScriptGateway {
  push(config: AppsScriptConfig, ops: SyncOp[]): Promise<PushResult>;
  pull(config: AppsScriptConfig, since?: string): Promise<PullResult>;
  ping(config: AppsScriptConfig): Promise<void>;
}

/** Must match PROTOCOL_VERSION in apps-script/Code.gs. */
export const PROTOCOL_VERSION = 4;

const OUTDATED_SCRIPT =
  'El Apps Script está desactualizado: pegá el Code.gs actual y publicalo como una versión nueva (ver apps-script/README.md)';

function endpoint(config: AppsScriptConfig): string {
  const problem = syncUrlProblem(config.url);
  if (problem) throw new SyncError(problem, true);
  return config.url;
}

/**
 * Talks to the Apps Script web app (apps-script/Code.gs).
 * - Every request is a POST with the token in the body: nothing secret is ever put in a URL.
 * - POST uses `text/plain` so the browser sends no CORS preflight (Apps Script cannot answer one).
 * - Apps Script answers through a redirect to googleusercontent.com, so redirects are followed.
 * - Apps Script always replies HTTP 200; success is the `ok: true` field of the JSON body.
 * - The timeout is above the server's worst case (it may wait 25 s for its lock before working),
 *   so a slow but successful request is not reported as failed and then repeated.
 * - Failures that retrying cannot fix are thrown as permanent `SyncError`s.
 */
export function createAppsScriptGateway(
  fetchFn: FetchFn = (input, init) => fetch(input, init),
  timeoutMs = 60_000,
): AppsScriptGateway {
  async function call(config: AppsScriptConfig, request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const url = endpoint(config);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ token: config.token, ...request }),
        redirect: 'follow',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      text = await res.text();
    } catch (e) {
      throw new SyncError(controller.signal.aborted ? 'Se agotó el tiempo de la sincronización' : `Error de red (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      clearTimeout(timer);
    }
    // 401/403/404: the deployment is gone or not shared with "Anyone"; waiting will not change that.
    if (!res.ok) throw new SyncError(`El servidor de sincronización respondió HTTP ${res.status}`, [401, 403, 404].includes(res.status));
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new SyncError('Respuesta inesperada: revisá que la URL termine en /exec y que el acceso del despliegue sea "Cualquier persona"', true);
    }
    if (!body || typeof body !== 'object') throw new SyncError('El servidor no confirmó la sincronización');
    const reply = body as Record<string, unknown>;
    if (reply.ok !== true) {
      if (reply.error === 'unauthorized') throw new SyncError('Token incorrecto', true);
      throw new SyncError(typeof reply.error === 'string' ? reply.error : 'El servidor no confirmó la sincronización', reply.permanent === true);
    }
    // An older script answers `ok` to requests it does not understand; its data would be ignored.
    if (reply.v !== PROTOCOL_VERSION) throw new SyncError(OUTDATED_SCRIPT, true);
    return reply;
  }

  return {
    async push(config: AppsScriptConfig, ops: SyncOp[]): Promise<PushResult> {
      const body = await call(config, { action: 'push', ops });
      return { current: parseSets(body.current).sets, rejected: parseRejected(body.rejected) };
    },
    async pull(config: AppsScriptConfig, since?: string): Promise<PullResult> {
      const body = await call(config, { action: 'pull', ...(since ? { since } : {}) });
      if (!Array.isArray(body.sets)) throw new SyncError(OUTDATED_SCRIPT, true);
      return { ...parseSets(body.sets), ...(typeof body.cursor === 'string' && body.cursor ? { cursor: body.cursor } : {}) };
    },
    async ping(config: AppsScriptConfig): Promise<void> {
      await call(config, { action: 'ping' });
    },
  };
}
