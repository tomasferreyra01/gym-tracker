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

const SIGN_IN_AGAIN = 'Sign in again to keep syncing';
const NOT_CONFIRMED = 'Sync was not confirmed by the server';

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
  const message = error.message || 'unknown error';
  if (status === 0) return new SyncError(`Network error (${message})`);
  if (status >= 500 || status === 408 || status === 429) return new SyncError(`Sync server answered HTTP ${status}`);
  return new SyncError(message, true);
}

/** Runs one RPC and returns its JSON object, or throws a `SyncError`. */
async function call(client: RpcClient, fn: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  let response: Awaited<ReturnType<RpcClient['rpc']>>;
  try {
    response = await client.rpc(fn, args);
  } catch (e) {
    throw new SyncError(`Network error (${e instanceof Error ? e.message : String(e)})`);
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
export function createSupabaseSyncGateway(client: RpcClient): SyncGateway {
  return {
    async push(ops: SyncOp[]): Promise<PushResult> {
      const body = await call(client, 'push_sets', { ops });
      // `applied` is the receipt: without it the server did not say it processed the batch.
      if (typeof body.applied !== 'number') throw new SyncError(NOT_CONFIRMED);
      return { current: parseSets(body.current).sets, rejected: parseRejected(body.rejected) };
    },
    async pull(since?: string): Promise<PullResult> {
      const body = await call(client, 'pull_sets', sinceArg(since));
      if (!Array.isArray(body.sets)) throw new SyncError(NOT_CONFIRMED);
      return { ...parseSets(body.sets), ...(typeof body.cursor === 'string' && body.cursor ? { cursor: body.cursor } : {}) };
    },
    async ping(): Promise<void> {
      // A pull past every stamp: it checks the session and the RPC without moving any data.
      await call(client, 'pull_sets', { since: Number.MAX_SAFE_INTEGER });
    },
  };
}

/** Stand-in when the build has no Supabase project. Nothing reaches it while nobody can sign in. */
export const unavailableSyncGateway: SyncGateway = (() => {
  const off = () => Promise.reject(new SyncError('Accounts are not available in this build', true));
  return { push: off, pull: off, ping: off };
})();
