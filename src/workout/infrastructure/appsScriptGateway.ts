import type { PullResult, PushResult, SyncConfig, SyncGateway, SyncOp } from '../application/ports';
import { DAY_KEYS, type DayKey, type SetEntry, type Side, type Unit } from '../domain/types';

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const SIDES: readonly Side[] = ['both', 'left', 'right'];
const UNITS: readonly Unit[] = ['kg', 'lb'];
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates a record coming from the Sheet; anything malformed (hand-edited rows) is dropped. */
export function parseRemoteSet(raw: unknown): SetEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return null;
  if (!DAY_KEYS.includes(r.dayKey as DayKey)) return null;
  if (typeof r.exercise !== 'string' || !r.exercise.trim()) return null;
  if (!SIDES.includes(r.side as Side) || !UNITS.includes(r.unit as Unit)) return null;
  if (!isNum(r.setNumber) || !isNum(r.weight) || !isNum(r.reps) || !isNum(r.createdAt) || !isNum(r.updatedAt)) return null;
  return {
    id: r.id,
    date: r.date,
    dayKey: r.dayKey as DayKey,
    exercise: r.exercise,
    setNumber: r.setNumber,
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

function endpoint(config: SyncConfig, params: Record<string, string>): string {
  let url: URL;
  try {
    url = new URL(config.url);
  } catch {
    throw new Error('The Apps Script URL is not a valid URL');
  }
  if (url.protocol !== 'https:') throw new Error('The Apps Script URL must start with https://');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

/**
 * Talks to the Apps Script web app (apps-script/Code.gs).
 * - POST uses `text/plain` so the browser sends no CORS preflight (Apps Script cannot answer one).
 * - Apps Script answers through a redirect to googleusercontent.com, so redirects are followed.
 * - Apps Script always replies HTTP 200; success is the `ok: true` field of the JSON body.
 * - The timeout is above the server's worst case (it may wait 25 s for its lock before working),
 *   so a slow but successful request is not reported as failed and then repeated.
 */
export function createAppsScriptGateway(
  fetchFn: FetchFn = (input, init) => fetch(input, init),
  timeoutMs = 60_000,
): SyncGateway {
  async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await fetchFn(url, { ...init, redirect: 'follow', cache: 'no-store', signal: controller.signal });
      text = await res.text();
    } catch (e) {
      throw new Error(controller.signal.aborted ? 'Sync timed out' : `Network error (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`Sync server answered HTTP ${res.status}`);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error('Unexpected response: check the URL ends in /exec and the deployment access is "Anyone"');
    }
    if (!body || typeof body !== 'object' || (body as { ok?: unknown }).ok !== true) {
      const error = (body as { error?: unknown } | null)?.error;
      throw new Error(error === 'unauthorized' ? 'Wrong token' : typeof error === 'string' ? error : 'Sync was not confirmed by the server');
    }
    return body as Record<string, unknown>;
  }

  return {
    async push(config: SyncConfig, ops: SyncOp[]): Promise<PushResult> {
      const body = await call(endpoint(config, {}), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ token: config.token, ops }),
      });
      return { current: parseSets(body.current).sets };
    },
    async pull(config: SyncConfig, since?: string): Promise<PullResult> {
      const body = await call(endpoint(config, { token: config.token, ...(since ? { since } : {}) }), { method: 'GET' });
      return { ...parseSets(body.sets), ...(typeof body.cursor === 'string' && body.cursor ? { cursor: body.cursor } : {}) };
    },
    async ping(config: SyncConfig): Promise<void> {
      await call(endpoint(config, { token: config.token, ping: '1' }), { method: 'GET' });
    },
  };
}
