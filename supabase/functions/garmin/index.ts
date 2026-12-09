// Edge Function `garmin`: the owner's Garmin activities for a range of days (at most 92).
//
// Self-contained on purpose (no local imports) so it can be pasted into the Supabase dashboard editor.
// Secrets to set: GARMIN_API_KEY (Garmin Personal API key) and GARMIN_OWNER_ID (the owner's Supabase user id).
// Deploy with "Verify JWT" OFF: the browser preflight (OPTIONS) carries no Authorization header and would be
// rejected by the platform check. The caller is verified in code below instead.

const GARMIN = 'https://personal.connectapi.garmin.com';
const TOKEN_URL = `${GARMIN}/personalapitoken-service/personal-api/personal-api-key/token`;
const LIST_URL = `${GARMIN}/activitylist-service/activities/search/activities`;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// The Garmin token lasts 24 h; it is kept while this instance stays warm. Never logged.
let cached: { token: string; expMs: number } | undefined;

class KeyRejected extends Error {}

const DAY_MS = 86_400_000;
const MAX_SPAN_DAYS = 92;

/** Strict "YYYY-MM-DD" that is a real calendar day, as UTC milliseconds; undefined otherwise. */
function dayMs(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value ? undefined : ms;
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Expiry of a JWT in ms (payload `exp`, base64url), 0 when unreadable. */
function jwtExpiryMs(jwt: string): number {
  try {
    const payload = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return Number(JSON.parse(atob(payload)).exp) * 1000 || 0;
  } catch {
    return 0;
  }
}

async function garminToken(apiKey: string): Promise<string> {
  if (cached && cached.expMs - Date.now() > 3_600_000) return cached.token;
  // The empty body makes fetch send Content-Length: 0, like the official client (without it Garmin may answer 400).
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { Accept: '*/*', Authorization: `ApiKey ${apiKey}` },
    body: new Uint8Array(0),
  });
  // Only 401/403 mean the key is bad; a 400 is a malformed request and must not tell the owner to rotate it.
  if (res.status === 401 || res.status === 403) throw new KeyRejected();
  if (!res.ok) throw new Error('token');
  const token = (await res.text()).trim(); // the body is the raw JWT, not JSON
  if (!token) throw new Error('token');
  cached = { token, expMs: jwtExpiryMs(token) };
  return token;
}

/** One page of the activity list; a stale token (401) is exchanged again once. */
async function listPage(apiKey: string, url: string): Promise<unknown[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await garminToken(apiKey);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (res.status === 401 && attempt === 0) {
      cached = undefined;
      continue;
    }
    if (!res.ok) throw new Error('list');
    const body = await res.json();
    return Array.isArray(body) ? body : [];
  }
  throw new Error('list');
}

const PAGE = 100;
const MAX_PAGES = 5;

/**
 * Every activity between `from` and `to`. Garmin may filter by local or GMT start (unverified), so the
 * query is widened by a day on each side and the client keeps the days it wants. No activity type
 * filter: strength_training is a subtype and the client keeps only those.
 */
async function listRange(apiKey: string, from: string, to: string): Promise<unknown[]> {
  const all: unknown[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${LIST_URL}?start=${page * PAGE}&limit=${PAGE}&startDate=${addDays(from, -1)}&endDate=${addDays(to, 1)}`;
    const entries = await listPage(apiKey, url);
    all.push(...entries);
    if (entries.length < PAGE) break;
  }
  return all;
}

/** Only these fields leave the function; owner names, ids and avatars are never forwarded. */
function whitelist(a: Record<string, any>) {
  return {
    activityId: a.activityId,
    activityName: a.activityName,
    typeKey: a.activityType?.typeKey,
    startTimeLocal: a.startTimeLocal,
    duration: a.duration,
    calories: a.calories,
    averageHR: a.averageHR,
    maxHR: a.maxHR,
  };
}

/** The signed-in user's id, resolved by Supabase Auth from the caller's JWT; undefined when invalid. */
async function callerId(req: Request): Promise<string | undefined> {
  const authorization = req.headers.get('Authorization');
  // The client sends its publishable/anon key as `apikey`; fall back to the injected env vars.
  let apikey = req.headers.get('apikey') ?? Deno.env.get('SUPABASE_ANON_KEY');
  if (!apikey) {
    try {
      apikey = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')['default'];
    } catch {
      /* no usable key */
    }
  }
  const base = Deno.env.get('SUPABASE_URL');
  if (!authorization || !apikey || !base) return undefined;
  const res = await fetch(`${base}/auth/v1/user`, { headers: { Authorization: authorization, apikey } });
  if (!res.ok) return undefined;
  return (await res.json())?.id;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let body: { from?: unknown; to?: unknown } | undefined;
  try {
    body = await req.json();
  } catch {
    /* handled below */
  }
  const fromMs = dayMs(body?.from);
  const toMs = dayMs(body?.to);
  if (fromMs === undefined || toMs === undefined || fromMs > toMs || (toMs - fromMs) / DAY_MS + 1 > MAX_SPAN_DAYS) {
    return json({ error: 'bad_request' }, 400);
  }

  const userId = await callerId(req);
  if (!userId) return json({ error: 'unauthorized' }, 401);

  // Owner gate: everyone else (and a function without secrets) just sees the feature as off.
  const ownerId = Deno.env.get('GARMIN_OWNER_ID');
  const apiKey = Deno.env.get('GARMIN_API_KEY');
  if (!ownerId || !apiKey || userId !== ownerId) return json({ enabled: false });

  try {
    const entries = await listRange(apiKey, body!.from as string, body!.to as string);
    return json({ enabled: true, activities: entries.filter((e) => e && typeof e === 'object').map(whitelist) });
  } catch (e) {
    return json({ enabled: true, error: e instanceof KeyRejected ? 'key_rejected' : 'unavailable' });
  }
});
