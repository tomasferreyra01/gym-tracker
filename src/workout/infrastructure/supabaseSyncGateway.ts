import { SyncError, type PullResult, type PushResult, type SyncGateway, type SyncOp } from '../application/ports';
import { parseRejected, parseSets } from './remoteSet';

/** A PostgREST error as supabase-js reports it (it returns failures as values). */
interface RpcError {
  message?: string;
  code?: string;
}

/** The slice of the Supabase client this adapter uses, so tests can stand in for it. */
export interface RpcClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: RpcError | null; status: number }>;
}

/** The slice of `SupabaseClient['auth']` used to renew the session before giving up on it. */
export interface SessionRefresher {
  refreshSession(): Promise<{ data: { session: unknown }; error: { name?: string; status?: number; message?: string } | null }>;
}

const SIGN_IN_AGAIN = 'Iniciá sesión de nuevo para seguir sincronizando';
const NOT_CONFIRMED = 'El servidor no confirmó la sincronización';

/** SQLSTATE 28000 (raised by the RPCs without a user) and PostgREST's JWT errors: the session is not valid. */
const isSessionError = (error: RpcError, status: number) =>
  status === 401 || error.code === '28000' || error.code === 'PGRST301' || error.code === 'PGRST303';

/**
 * - the session is gone or rejected: permanent, the person has to sign in again;
 * - no answer, timeouts, rate limits and server-side failures: transient, retried with backoff;
 * - anything else PostgREST refuses (a bad request, a missing function): permanent, with its message.
 */
function toSyncError(error: RpcError, status: number): SyncError {
  if (isSessionError(error, status)) return new SyncError(SIGN_IN_AGAIN, true);
  const message = error.message || 'error desconocido';
  if (status === 0) return new SyncError(`Error de red (${message})`);
  if (status >= 500 || status === 408 || status === 429) return new SyncError(`El servidor de sincronización respondió HTTP ${status}`);
  return new SyncError(message, true);
}

/**
 * Forces a token refresh. A refresh that cannot reach the server is transient; one the server
 * refuses (revoked or unknown refresh token) means the session is really over.
 */
async function refresh(auth: SessionRefresher): Promise<void> {
  let result: Awaited<ReturnType<SessionRefresher['refreshSession']>>;
  try {
    result = await auth.refreshSession();
  } catch (e) {
    throw new SyncError(`Error de red (${e instanceof Error ? e.message : String(e)})`);
  }
  const { error } = result;
  if (error && (error.name === 'AuthRetryableFetchError' || error.status === 0)) throw new SyncError(`Error de red (${error.message ?? 'sin conexión'})`);
  if (error || !result.data.session) throw new SyncError(SIGN_IN_AGAIN, true);
}

async function rpc(client: RpcClient, fn: string, args: Record<string, unknown>) {
  try {
    return await client.rpc(fn, args);
  } catch (e) {
    throw new SyncError(`Error de red (${e instanceof Error ? e.message : String(e)})`);
  }
}

/**
 * Runs one RPC and returns its JSON object, or throws a `SyncError`. A rejected session gets one
 * forced refresh and one retry first: the client falls back to the anonymous key when a refresh
 * hiccups, which looks exactly like a signed-out caller.
 */
async function call(client: RpcClient, auth: SessionRefresher | undefined, fn: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  let response = await rpc(client, fn, args);
  if (response.error && auth && isSessionError(response.error, response.status)) {
    await refresh(auth);
    response = await rpc(client, fn, args);
  }
  if (response.error) throw toSyncError(response.error, response.status);
  const body = response.data;
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SyncError(NOT_CONFIRMED);
  return body as Record<string, unknown>;
}

/** The cursor as the number the RPC takes; undefined (send nothing) when there is none or it is unusable. */
function sinceArg(since: string | undefined): Record<string, number> {
  // Digits only: Number('') is 0, which would silently stand for "everything after stamp 0".
  const n = since !== undefined && /^\d+$/.test(since) ? Number(since) : Number.NaN;
  return Number.isSafeInteger(n) ? { since: n } : {};
}

/**
 * The signed-in user's sets on Supabase, through the `push_sets` / `pull_sets` RPCs of
 * supabase/migrations/0001_sets.sql. Who the user is comes from the client's session, never from
 * anything the app sends.
 */
export function createSupabaseSyncGateway(client: RpcClient, auth?: SessionRefresher): SyncGateway {
  return {
    async push(ops: SyncOp[]): Promise<PushResult> {
      const body = await call(client, auth, 'push_sets', { ops });
      // `applied` is the receipt: without it the server did not say it processed the batch.
      if (typeof body.applied !== 'number') throw new SyncError(NOT_CONFIRMED);
      return { current: parseSets(body.current).sets, rejected: parseRejected(body.rejected) };
    },
    async pull(since?: string): Promise<PullResult> {
      const body = await call(client, auth, 'pull_sets', sinceArg(since));
      if (!Array.isArray(body.sets)) throw new SyncError(NOT_CONFIRMED);
      return { ...parseSets(body.sets), ...(typeof body.cursor === 'string' && body.cursor ? { cursor: body.cursor } : {}) };
    },
    async ping(): Promise<void> {
      // A pull past every stamp: it checks the session and the RPC without moving any data.
      await call(client, auth, 'pull_sets', { since: Number.MAX_SAFE_INTEGER });
    },
  };
}

/** Stand-in when the build has no Supabase project. Nothing reaches it while nobody can sign in. */
export const unavailableSyncGateway: SyncGateway = (() => {
  const off = () => Promise.reject(new SyncError('Las cuentas no están disponibles en esta versión', true));
  return { push: off, pull: off, ping: off };
})();
