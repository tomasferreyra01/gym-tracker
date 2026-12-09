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
- **UNVERIFIED:** rate limits, history depth, CORS, the full key terms, the web URL pattern for an activity, and whether `startDate`/`endDate` filter by local or GMT start.

## T0 findings (2026-12-08, the owner's real responses)
- **Token:** worked with an empty POST that sends `Content-Length: 0`, like the official client. The first probe got HTTP 400, either at the token step (no `Content-Length`) or at the list step (`activityType=strength_training`, which is a subtype). That run could not tell which.
- **Strength type:** the type catalog has `{"key":"strength_training","parent":"fitness_equipment"}`. In list entries it appears as `activityType: { typeId: 13, typeKey: "strength_training", parentTypeId: 29 }`. Filter it locally by `activityType.typeKey`. Do not pass it as `activityType=` (it is a subtype).
- **The list already carries everything needed,** so no detail call is required. Per entry:
  - `activityId` (number, e.g. 25292375670)
  - `activityName` ("Fuerza")
  - `startTimeLocal` and `startTimeGMT` (`"YYYY-MM-DD HH:mm:ss"`)
  - `duration` (seconds, float)
  - `calories` (kcal, float)
  - `averageHR` and `maxHR` (bpm, float)
- **Optional fields:** some are `null` (`deviceId`, `locationName`, `startLatitude`). Indoor strength has no GPS.
- **Personal fields to strip:** the list also carries `ownerFullName`, `ownerDisplayName`, `ownerId` and `ownerProfileImageUrl*`. The function must forward only a field whitelist.
- **Extras available (not in scope):** `totalSets`, `totalReps`, `summarizedExerciseSets` (auto-detected exercise categories), training effect, HR time in zones.
- **Detail endpoint:** adds `minHR` and `timeZoneUnitDTO`. Not needed.
- **Sample files** (personal, never committed): `garmin-list.json` and `garmin-detail.json` in the session scratchpad.

## Design decisions
- **The key stays server-side.** It lives only in Supabase Edge Function secrets, set by the user in the dashboard. It never goes into chat, code, the browser or git. Calling Garmin from the browser is ruled out (long-lived secret; CORS unknown).
- **Owner gate on the server.** The function verifies the caller's JWT and compares the user id with `GARMIN_OWNER_ID`. Anyone else gets `{ enabled: false }`, and the client renders nothing. Friends never see the feature.
- **Thin function, tested mapping.** The function is one Deno file that can be pasted in the dashboard editor.
  - It lists a date range with no type filter (see "Ranged requests").
  - It forwards only whitelisted fields (`activityId`, `activityName`, `activityType.typeKey`, `startTimeLocal`, `duration`, `calories`, `averageHR`, `maxHR`).
  - Mapping, the strength filter, matching the day by the `startTimeLocal` date, formatting and missing data live in `src/` with vitest tests on a synthetic fixture shaped like the T0 sample (no personal values).
- **No new tables.** The token is exchanged per invocation and reused while the function instance is warm. Results are fetched live per day.
- **Key expiry.**
  - When the token exchange answers 401 or 403, the function returns `{ enabled: true, error: 'key_rejected' }` and the screen shows one quiet note.
  - A 400 or any other failure returns `unavailable`, which renders nothing.
  - The user rotates the key yearly. Garmin emails a reminder a week before.
- **Ranged requests (accepted correction).** The function takes `{ from, to }` (at most 92 days) and queries one extra day on each side, because local vs GMT filtering is unverified. It reads 100 entries per page, up to 5 pages.
  - The client groups strength activities by their `startTimeLocal` day.
  - `useWatchDays(dates)` requests only dates it does not know yet, split into spans of at most 92 days.
  - Only `ok` answers for past days are cached. Whether a day counts as past is decided when the request is made.
  - Log passes `[today]`; History passes the shown sessions' dates.
  - Why: showing Garmin only under the newest session did not meet the objective, and one request per day would scale with the list.
- **Deploy.** The function is deployed with platform "Verify JWT" OFF, because the browser preflight carries no JWT. The function verifies the caller itself through `GET /auth/v1/user`.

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
- [x] T0 Probe (user + parent, inline): the user created the Personal API key and ran the probe script. Findings are under "T0 findings".
- [x] T1 Domain (delegated writer; writer trigger: 5 files): `src/watch/` mapping and selector, port, duration/kcal/ppm formatters, synthetic fixture. Commit 881df6d.
- [x] T2 Edge Function and adapter (delegated writer; 4 files): `supabase/functions/garmin/index.ts` (CORS, `/auth/v1/user`, owner gate, token cache, whitelist), the `functions.invoke` adapter (404 maps to disabled) and `services.watch`. Commit 35a2d0a.
- [x] T3 UI (delegated writer; 5 files): `WatchActivityCards` in Log (end of screen) and History. Commit 697a7d3. Correction cb73c2a:
  - History shows the card under every listed session, using ranged requests.
  - Review fixes.
  - Tests for the cache rules and the card states.
- [x] T4 Real test (user, on the Vercel preview of feat/garmin-activities): the user set the secrets, deployed the function with "Verify JWT with legacy secret" off, and saw the Garmin cards: "quedo perfecto". The "Ver en Garmin Connect" link (`/modern/activity/<id>`) opened the right activity in Garmin Connect (`connect.garmin.com/app/activity/.../25284752198`), so the API id is the Connect id.

## User actions needed
- [x] Create the Personal API key at connect.garmin.com/app/settings/personalApiToken. Keep it in a password manager and never paste it in chat.
- [x] Run the probe script in a separate terminal.
- [x] Set the two secrets in Supabase and deploy the function from the dashboard.

## Progress
- 2026-12-08: the user chose owner-only. Research done (official Python client source, Personal API FAQ). Strava plan parked. Doc created (dcee90d).
- 2026-12-08: T0 done. The second probe run returned 200 on token, types, list and detail. Field names verified (see T0 findings). Next: T1–T3, one delegated writer with one work-unit commit per task.
- 2026-12-08: T1–T3 done with one delegated writer.
  - Checks after each task: `npx tsc --noEmit` clean; `npm test -- --run` passing (408 after T3); `npm run build` OK.
  - Verification: RDD is off globally. The assessment was "unassessable" (untracked `.atl/`), so it was treated as high and an independent read-only reviewer ran.
  - Review result: nothing blocking (owner gate, no key or personal-field leak, auth sound). It found two should-fix items and several nits: a `disabled` answer was cached, "past" was decided at resolve time, a token 400 was shown as `key_rejected`, and the hook and card had no tests.
  - Bounded correction cb73c2a fixed those and added History ranged requests: 29 files, 422 tests passing, tsc clean, build OK. Parent spot check: `npm test -- --run` gave 422 passed.
  - Not verified: the Edge Function has not been run (no Deno runner, no remote calls). It will be exercised in T4.
  - Next: T4.
- 2026-12-08: the branch was pushed (user approved) and T4 verified by the user on the preview ("quedo perfecto"). All tasks are done. Next: the merge to main, when the user asks.
- 2026-12-08: the user asked whether to also label sets in Garmin Connect, or to sync Liftrack sets to Garmin.
  - Answer: no. Garmin calories are computed from heart rate and the user profile (Firstbeat), not from exercise labels; a forum report says labeling afterwards did not change calories.
  - The Personal API is read-only, so pushing sets to Garmin is not possible with it. Writing to Garmin stays out of scope.
- 2026-12-09: UI polish after user feedback, commit 4e6d33c:
  - The official Garmin tag PNG (black variant from Garmin's style-guide pack, scaled to 240×82, not altered) replaces the "Garmin" text label, per the API brand guidelines attribution rule.
  - The header is now a 44 px row.
  - Row dividers now apply inside `.kv-list`.
  - "Ver en Garmin Connect" is a 44 px link row with an `ArrowUpRightIcon`.
  - Checks: tsc clean, 422/422 tests, build OK. Parent spot check: tests 422 passed.
  - The branch was pushed for the preview at the user's request ("Pushea todo").
- 2026-12-09: logo changed after user feedback, commit dcd814d:
  - The boxed tag looked bad. The user offered the old delta logo, which has a white background, black letters and is not usable on dark.
  - Garmin's Consumer Brand Style Guide (V.10.2025) defines two logos: "Standard" (wordmark, no delta) and "Garmin Tag", each only in black or white.
  - Now: the official Standard wordmark from `Garmin-Logo-Without-Delta.zip`, trimmed of its built-in clear space and scaled to 330×47. White in dark mode and black in light mode, through `<picture>`. Shown 14 px tall and aligned with the card edge, with 14 px clear space below.
  - "Ver en Garmin Connect" is now semibold in `--accent-2`.
  - Checks: tsc clean, 422/422 tests, build OK. Pushed for the preview.
- 2026-12-09: commit 0f903b5. The user supplied a white delta Garmin logo (transparent, 3794×1024), scaled to 300×81 and shown 22 px tall in dark mode. Light mode keeps the official black standard wordmark at 13 px until a black-letter delta version is available. Checks: tsc clean, 422/422 tests, build OK. Pushed for the preview.
- 2026-12-09: merged into main and pushed (user: "mandalo a main").
  - main had advanced with d3c58b2 and 71ba8f5 from another session, so this was a non-fast-forward merge with no conflicts.
  - Checks on the merged tree before the push are recorded in the merge report.
- 2026-12-09: the owner chose to put the logo back on the card edge (over the text column). Commit 33a1d73, fast-forwarded to main and pushed (user: "pushealo a main de una"). Build OK, 422/422 tests.
