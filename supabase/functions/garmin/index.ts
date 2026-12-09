// Edge Function `garmin`: the owner's Garmin activities for one day.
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
  if ([400, 401, 403].includes(res.status)) throw new KeyRejected();
  if (!res.ok) throw new Error('token');
  const token = (await res.text()).trim(); // the body is the raw JWT, not JSON
  if (!token) throw new Error('token');
  cached = { token, expMs: jwtExpiryMs(token) };
  return token;
}

async function listDay(apiKey: string, date: string): Promise<unknown[]> {
  // No activity type filter: strength_training is a subtype and the client keeps only those.
  const url = `${LIST_URL}?start=0&limit=20&startDate=${date}&endDate=${date}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await garminToken(apiKey);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (res.status === 401 && attempt === 0) {
      cached = undefined; // stale token: exchange again once
      continue;
    }
    if (!res.ok) throw new Error('list');
    const body = await res.json();
    return Array.isArray(body) ? body : [];
  }
  throw new Error('list');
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

  let date: unknown;
  try {
    date = (await req.json())?.date;
  } catch {
    /* handled below */
  }
  const valid =
    typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);
  if (!valid) return json({ error: 'bad_request' }, 400);

  const userId = await callerId(req);
  if (!userId) return json({ error: 'unauthorized' }, 401);

  // Owner gate: everyone else (and a function without secrets) just sees the feature as off.
  const ownerId = Deno.env.get('GARMIN_OWNER_ID');
  const apiKey = Deno.env.get('GARMIN_API_KEY');
  if (!ownerId || !apiKey || userId !== ownerId) return json({ enabled: false });

  try {
    const entries = await listDay(apiKey, date as string);
    return json({ enabled: true, activities: entries.filter((e) => e && typeof e === 'object').map(whitelist) });
  } catch (e) {
    return json({ enabled: true, error: e instanceof KeyRejected ? 'key_rejected' : 'unavailable' });
  }
});
