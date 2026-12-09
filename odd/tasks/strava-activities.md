# Strava activities next to the workout

Locator: `odd/tasks/strava-activities.md` · Engram mirror: `odd/strava-activities/tasks`

**Status: PARKED (2026-12-08).** The user decided the integration is only for themselves ("Solo para mí"). Garmin's official Personal API reads the watch data directly and fits single-user use, so it replaces this plan: see `odd/tasks/garmin-activities.md`. Keep this document for when friends need their own watch data (Strava OAuth supports up to 10 athletes). No Strava API app was created.

## Objective
Each user can connect their own Strava account. Liftrack shows that day's strength activity (duration, calories, average and max heart rate), recorded on a Garmin watch and synced Garmin Connect → Strava, next to the logged workout in Log and History.

## Problem / why
- The user records "Fuerza" on a Garmin Forerunner 165 Music while logging sets in Liftrack. The watch data (calories, heart rate) lives elsewhere.
- Garmin's own API is partner-only, so the route is Garmin Connect → Strava (already linked by the user) → Strava API.

## Scope (authorized, user 2026-12-08: "podemos realizar la integracion de mientras")
- Supabase:
  - Tables for Strava connections and tokens, OAuth state nonces, and a short-lived activity cache.
  - One Edge Function for connect, callback exchange, activities and disconnect.
- Client:
  - "Conectar con Strava" and "Desconectar" in Settings.
  - OAuth callback page.
  - An activity card for the day in Log and History, with the required Strava and Garmin attribution.
- Out of scope: webhooks (optional in the policy; revisit for deauthorization), writing to Strava, heart-rate streams and charts.

## Research findings (2026-12-08, primary sources; details in the progress log)
- **Athlete capacity:** a new app starts at 1 athlete. It can self-upgrade to 10 in the API settings without review. More than 10 needs Strava review, with no guaranteed outcome or timing. A Strava subscription may be required to create or hold an app (FAQ); confirm when the app is created.
- **Retention (API Policy effective 2026-06-01):**
  - §6.2: cache at most 7 days.
  - §5.5: no persistent index.
  - §6.3 / §7.4: reflect deletions within 48 h, and delete within 30 days on revoke.
  - Show data only to its own user.
  - No AI use.
  - Attribution: "Powered by Strava", "View on Strava" links, and Garmin attribution for Garmin-sourced data (§4.4).
- **OAuth:**
  - Use `https://www.strava.com/oauth/authorize` with scope `activity:read_all` and a `state` parameter.
  - Tokens last 6 h. Refresh rotates the refresh token and invalidates the old one, so refresh must be atomic per user.
  - Revoke with `POST /oauth/revoke`.
  - The callback domain is a single host. Whether `*.supabase.co` is accepted is UNVERIFIED.
- **Data:**
  - `calories` comes from `GET /activities/{id}`, probably not from the list endpoint.
  - HR averages are in the list; `has_heartrate` may be false.
  - The `WeightTraining` sport_type is UNVERIFIED.
  - Strava support says Garmin strength activities carry calories and average HR when available.
- **Rate limits:** 100 reads per 15 min and 1000 per day per app by default; 200/2000 after the upgrade to 10 athletes.
- **Supabase:**
  - Edge Functions can be deployed from the dashboard editor, with no CLI.
  - Secrets are set in the dashboard.
  - `supabase.functions.invoke` sends the user's JWT.

## Design decisions
- **Live fetch with a 7-day cache.** Activities are fetched from Strava when a day is shown, and cached at most 7 days in a cache table that is purged on read and on a schedule. Workout sets stay permanent; Strava values are never persisted beyond the cache. This follows §6.2/§5.5; permanent storage would need a written OK from developers@strava.com.
- **Callback.** `redirect_uri` is a static page on `https://liftrack.vercel.app` (the callback domain the user controls). The page POSTs `code` and `state` to the Edge Function.
  - Before redirecting, the user is bound to the flow by a server-side nonce (`state`), created by the function under the user's JWT.
  - The callback never trusts a raw user id, and works even if iOS opens it outside the installed PWA, where storage and session are separate.
- **Tokens.** Stored only in tables with no client policies (service role only). The client secret lives only in Edge Function secrets. Nobody pastes it into chat or code.
- **Previews.** OAuth only works on production (`liftrack.vercel.app`) and localhost. Vercel previews cannot complete the connect flow.

## Constraints
- Keep the existing auth, sync and gate contracts. Strava is optional per user and never blocks the app.
- UI copy is in Spanish (voseo). Code, comments and commits are in English.
- Handle missing calories or HR gracefully. Handle no activity on a given day.

## TDD
- Mode: off (source: no project/session TDD configuration, same as previous feature docs).
- Runner: vitest (`npm test -- --run`), `npx tsc --noEmit`, `npm run build`. The Edge Function is Deno and has no local runner here; keep its logic in pure modules that can be tested from vitest where possible.

## Delivery
- Branch `feat/strava-activities`, with work-unit commits and one final merge to main (chain strategy `feature-branch-chain`, as in the previous features). Forecast about 900 authored lines (SQL ~150, function ~300, client ~450).

## Tasks
- [ ] T1 Schema `supabase/migrations/0002_strava.sql`: `strava_connections` (user_id PK, athlete_id, tokens, expires_at, scope), `strava_oauth_states` (nonce, user_id, expires_at), `strava_activity_cache` (user_id, activity id, day, fields, fetched_at; purge > 7 days). RLS on, no client policies on token and state tables, explicit grants. Applied by the user in the SQL editor.
- [ ] T2 Edge Function `supabase/functions/strava/` with these actions:
  - `start`: JWT; creates a nonce and returns the authorize URL.
  - `exchange`: no JWT; checks the nonce, exchanges the code, stores the tokens.
  - `status`: JWT.
  - `activities`: JWT; date range, atomic refresh, list + detail for calories, cache ≤ 7 days.
  - `disconnect`: JWT; revoke, then delete tokens and cache.

  Pure logic is shared with vitest. Deployed by the user via the dashboard editor, with secrets set by the user.
- [ ] T3 Client:
  - Strava port and adapter (`functions.invoke`).
  - Settings connect/disconnect, using the brand-compliant button.
  - The static callback page.
  - The day activity card in Log and History, with attribution, the "Ver en Strava" link and the missing-data states.
- [ ] T4 Real test: user creates the Strava API app, deploys, connects, and sees a Garmin Fuerza activity next to the day's workout.

## User actions needed
- [ ] Create the Strava API app at strava.com/settings/api (callback domain `liftrack.vercel.app`). Report whether a subscription is required. Share the Client ID (public); never share the Client Secret.
- [ ] Record a short test "Fuerza" activity on the watch, so there is real data to check.
- [ ] Later: set the Edge Function secrets, deploy the function, and apply the SQL.

## Progress
- 2026-12-08: research done (Strava developer docs, API policy 2026-06-01, Supabase Edge Functions docs); doc created; branch `feat/strava-activities` from main 4918657. Next: user creates the Strava app; T1.
