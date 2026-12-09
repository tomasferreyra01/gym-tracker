# Garmin activities next to the workout (owner only)

Locator: `odd/tasks/garmin-activities.md` · Engram mirror: `odd/garmin-activities/tasks`

## Objective
Show the day's strength activity, recorded as "Fuerza" on the Forerunner 165 Music, next to the logged workout in Log and History: duration, calories, and average and max heart rate. Only the owner's account sees it.

## Problem / why
- The watch data (calories, heart rate) lives in Garmin Connect, while the sets live in Liftrack.
- The user decided the integration is only for themselves ("Solo para mí", 2026-12-08).
- Garmin's official Personal API gives an account owner programmatic access to their own data with a self-generated key: no approval, no Strava in between.
- This replaces the Strava plan, which is parked in `odd/tasks/strava-activities.md` for a possible multi-user future.

## Scope (authorized: "podemos realizar la integracion de mientras" + "Solo para mí")
- **Supabase Edge Function `garmin`:**
  - Owner-only: the JWT user must equal the `GARMIN_OWNER_ID` secret.
  - Exchanges the `GARMIN_API_KEY` secret for an access token.
  - Returns the owner's activities for a date.
- **Client:**
  - Watch-activity domain mapping, port and adapter.
  - Day activity card in Log and History.
  - The feature stays invisible to everyone else.
- **Out of scope:**
  - Strava.
  - Unofficial Garmin login libraries or MCP servers (rejected: password login, deprecated `garth`, terms of service).
  - Heart-rate charts, FIT parsing, writing to Garmin.

## Research findings (2026-12-08, primary sources)
- **Key:** created by the user at connect.garmin.com/app/settings/personalApiToken. Expiry is 30/90/180/365 days, and the key is shown once. It must be protected "like a password" (Personal API FAQ).
- **Token:** `POST https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token`
  - Headers: `Authorization: ApiKey <key>`, `Accept: */*`.
  - The response body is the raw JWT as plain text, not JSON. Expiry is the JWT `exp`. The token lasts 24 h and there is no refresh token. Source: official Python client `garmin/connect-personal-api-python`, `auth.py`.
- **Data calls:** `Authorization: Bearer <token>`, `Accept: application/json`.
  - List: `GET /activitylist-service/activities/search/activities` with `start`, `limit`, `startDate`/`endDate` (`YYYY-MM-DD`), `activityType`, `activitySubType`.
  - Detail: `GET /activity-service/activity/{id}`.
  - Type list: `GET /activity-service/activity/activityTypes/simple`. Keys are snake_case, for example `trail_running`.
- **Terms:** "for personal use", the user's own data, "not intended for commercial applications serving multiple end users". That fits owner-only use.
- **UNVERIFIED:**
  - Activity field names, the strength type key, and whether the list already carries calories and HR (resolved by T0).
  - Rate limits, history depth, CORS, the full key terms, and the web URL pattern for an activity.

## Design decisions
- **The key stays server-side.** It lives only in Supabase Edge Function secrets, set by the user in the dashboard. It never goes into chat, code, the browser or git. Calling Garmin from the browser is ruled out (long-lived secret; CORS unknown).
- **Owner gate on the server.** The function verifies the caller's JWT and compares the user id with `GARMIN_OWNER_ID`. Anyone else gets `{ enabled: false }`, and the client renders nothing. Friends never see the feature.
- **Thin function, tested mapping.** The function is one Deno file that can be pasted in the dashboard editor. It forwards the day's activities trimmed to a whitelist of fields. Mapping to the domain type, formatting and missing-data handling live in `src/` with vitest tests built from the T0 sample.
- **No new tables.** The token is exchanged per invocation and reused while the function instance is warm. Results are fetched live per day.
- **Key expiry.** When Garmin refuses the key, the function returns `{ enabled: true, error: 'key_expired' }` and the card says so quietly. The user rotates the key yearly. Garmin emails a reminder a week before.

## Constraints
- Keep the existing auth, sync and gate contracts. The integration is optional and never blocks the app; offline or on error, the card stays hidden or shows a quiet note.
- UI copy is in Spanish (voseo). Code, comments and commits are in English.
- Handle missing calories or HR, no activity that day, and several activities that day.

## TDD
- Mode: off (no project/session TDD configuration, same as previous feature docs).
- Runner: vitest (`npm test -- --run`), `npx tsc --noEmit`, `npm run build`. The Edge Function is Deno with no local runner; its logic stays minimal, and the mapping is tested in vitest.

## Delivery
- Branch `feat/garmin-activities`, work-unit commits, one final merge to main.
- Chain strategy `feature-branch-chain`, as in the previous features.
- Forecast is about 650 authored lines: domain + tests ~270, function ~120, adapter ~60, UI ~200.

## Tasks
- [ ] T0 Probe (user + parent, inline):
  - The user creates the Personal API key, with a 1-year expiry.
  - The user runs the probe script in their own terminal. The key is typed hidden and sent only to Garmin.
  - The parent reads the sample and records the real field names, the strength type key, and whether the list carries calories and HR.
- [ ] T1 Domain (delegated writer):
  - `WatchActivity` type and mapping from the Garmin payload (pure, vitest with a fixture derived from T0).
  - Duration and heart-rate formatting.
  - Port `WatchActivities` (`forDay(date)` → `{ enabled, activities, error? }`).
- [ ] T2 Edge Function `supabase/functions/garmin/index.ts` and client adapter (delegated writer):
  - Function: CORS, JWT verification, owner gate, token exchange, list for a date, field whitelist.
  - Adapter: `supabase.functions.invoke`, with a no-op adapter when accounts are unavailable.
- [ ] T3 UI (delegated writer): day activity card in Log and History, with missing-data, multiple-activity and key-expired states. Hidden when not enabled.
- [ ] T4 Real test: the user sets the secrets `GARMIN_API_KEY` and `GARMIN_OWNER_ID`, deploys the function, and sees a Fuerza activity next to the day's workout.

## User actions needed
- [ ] Create the Personal API key (1 year) at connect.garmin.com/app/settings/personalApiToken. Keep it in a password manager and never paste it in chat.
- [ ] Run the probe script in a separate terminal and say when it is done.
- [ ] Later: set the two secrets in Supabase and deploy the function from the dashboard.

## Progress
- 2026-12-08: the user chose owner-only. Research done (official Python client source, Personal API FAQ). Strava plan parked. Doc created. Next: T0.
