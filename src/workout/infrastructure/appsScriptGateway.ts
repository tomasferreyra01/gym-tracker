import { SyncError, type PullResult, type PushResult, type RejectedChange, type SyncConfig, type SyncGateway, type SyncOp } from '../application/ports';
import { syncUrlProblem } from '../application/syncUrl';
import { dayKeyOf } from '../domain/dates';
import { legacyRoutineId } from '../domain/routines';
import { MAX_DROPS } from '../domain/sets';
import { DAY_KEYS, ROUTINE_ID_PATTERN, type DayKey, type RoutineId, type SetEntry, type Side, type Unit } from '../domain/types';

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const SIDES: readonly Side[] = ['both', 'left', 'right'];
const UNITS: readonly Unit[] = ['kg', 'lb'];
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The weekday and routine of a remote record. A row written before protocol 3 has no `routineId`
 * and its `dayKey` names the routine it was logged under (Monday = Push…): it gets that routine,
 * and the weekday is read from its date. Undefined when the row cannot be placed.
 */
function remoteRoutine(r: Record<string, unknown>, date: string): { dayKey: DayKey; routineId: RoutineId } | undefined {
  if (r.routineId === undefined || r.routineId === null || r.routineId === '') {
    const routineId = legacyRoutineId(r.dayKey);
    const dayKey = dayKeyOf(date) as DayKey | undefined;
    return routineId && dayKey ? { dayKey, routineId } : undefined;
  }
  if (typeof r.routineId !== 'string' || !ROUTINE_ID_PATTERN.test(r.routineId)) return undefined;
  return DAY_KEYS.includes(r.dayKey as DayKey) ? { dayKey: r.dayKey as DayKey, routineId: r.routineId } : undefined;
}

/**
 * The drop position of a remote record: 0 when the row has none (every row written before
 * protocol 4, and every main segment). Undefined when the cell holds something else.
 */
function remoteDrop(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return 0;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_DROPS ? raw : undefined;
}

/** Validates a record coming from the Sheet; anything malformed (hand-edited rows) is dropped. */
export function parseRemoteSet(raw: unknown): SetEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return null;
  const placed = remoteRoutine(r, r.date);
  if (!placed) return null;
  if (typeof r.exercise !== 'string' || !r.exercise.trim()) return null;
  if (!SIDES.includes(r.side as Side) || !UNITS.includes(r.unit as Unit)) return null;
  if (!isNum(r.setNumber) || !isNum(r.weight) || !isNum(r.reps) || !isNum(r.createdAt) || !isNum(r.updatedAt)) return null;
  const drop = remoteDrop(r.drop);
  if (drop === undefined) return null;
  return {
    id: r.id,
    date: r.date,
    dayKey: placed.dayKey,
    routineId: placed.routineId,
    exercise: r.exercise,
    setNumber: r.setNumber,
    ...(drop > 0 ? { drop } : {}),
    side: r.side as Side,
    weight: r.weight,
    unit: r.unit as Unit,
    reps: r.reps,
    ...(isNum(r.rir) ? { rir: r.rir } : {}),
    ...(typeof r.note === 'string' && r.note ? { note: r.note } : {}),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ...(r.deleted === true ? { deleted: true } : {}),
  };
}

function parseSets(raw: unknown): { sets: SetEntry[]; dropped: number } {
  const rows = Array.isArray(raw) ? raw : [];
  const sets = rows.map(parseRemoteSet).filter((s): s is SetEntry => s !== null);
  return { sets, dropped: rows.length - sets.length };
}

/** Must match PROTOCOL_VERSION in apps-script/Code.gs. */
export const PROTOCOL_VERSION = 4;

const OUTDATED_SCRIPT =
  'The Apps Script is out of date: paste the current Code.gs and deploy it as a new version (see apps-script/README.md)';

function endpoint(config: SyncConfig): string {
  const problem = syncUrlProblem(config.url);
  if (problem) throw new SyncError(problem, true);
  return config.url;
}

function parseRejected(raw: unknown): RejectedChange[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is { id: string; reason?: unknown } => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string')
    .map((r) => ({ id: r.id, reason: typeof r.reason === 'string' ? r.reason : 'invalid' }));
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
): SyncGateway {
  async function call(config: SyncConfig, request: Record<string, unknown>): Promise<Record<string, unknown>> {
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
      throw new SyncError(controller.signal.aborted ? 'Sync timed out' : `Network error (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      clearTimeout(timer);
    }
    // 401/403/404: the deployment is gone or not shared with "Anyone"; waiting will not change that.
    if (!res.ok) throw new SyncError(`Sync server answered HTTP ${res.status}`, [401, 403, 404].includes(res.status));
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new SyncError('Unexpected response: check the URL ends in /exec and the deployment access is "Anyone"', true);
    }
    if (!body || typeof body !== 'object') throw new SyncError('Sync was not confirmed by the server');
    const reply = body as Record<string, unknown>;
    if (reply.ok !== true) {
      if (reply.error === 'unauthorized') throw new SyncError('Wrong token', true);
      throw new SyncError(typeof reply.error === 'string' ? reply.error : 'Sync was not confirmed by the server', reply.permanent === true);
    }
    // An older script answers `ok` to requests it does not understand; its data would be ignored.
    if (reply.v !== PROTOCOL_VERSION) throw new SyncError(OUTDATED_SCRIPT, true);
    return reply;
  }

  return {
    async push(config: SyncConfig, ops: SyncOp[]): Promise<PushResult> {
      const body = await call(config, { action: 'push', ops });
      return { current: parseSets(body.current).sets, rejected: parseRejected(body.rejected) };
    },
    async pull(config: SyncConfig, since?: string): Promise<PullResult> {
      const body = await call(config, { action: 'pull', ...(since ? { since } : {}) });
      if (!Array.isArray(body.sets)) throw new SyncError(OUTDATED_SCRIPT, true);
      return { ...parseSets(body.sets), ...(typeof body.cursor === 'string' && body.cursor ? { cursor: body.cursor } : {}) };
    },
    async ping(config: SyncConfig): Promise<void> {
      await call(config, { action: 'ping' });
    },
  };
}
