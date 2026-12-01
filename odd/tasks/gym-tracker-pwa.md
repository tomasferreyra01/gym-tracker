# Feature: gym-tracker-pwa

## Objective
Replace the "RUTINA GYM 2026.xlsx" weekly-matrix spreadsheet with a mobile-first PWA (installed on iPhone via Safari "Add to Home Screen") to log sets quickly at the gym and view progress over time, synced to a Google Sheet so data is visible from a computer.

## Problem / Why
- Weekly matrix layout (exercise rows x S1..S4 columns) wastes cells (S4, RIR mostly empty) and is slow to edit on a phone.
- No unit field: lb values live as "lbs" in notes, so kg/lb are mixed.
- No support for unilateral sets (left/right with different reps).
- Exercises change on the fly (busy machines); names drift ("Jalón uni", "Jalon unilateral", "Jalón unilateral ").

## Scope (authorized)
- Mobile-first React + TypeScript PWA (Vite, vite-plugin-pwa), offline-capable.
- Data model: one record per set.
- Local-first storage (IndexedDB) + sync to Google Sheet via a Google Apps Script web app.
- Logging screen, history, progress stats/charts, settings.
- GitHub Pages deploy workflow (no push until the user configures their PERSONAL GitHub account).
- Out of scope for now: importing historical xlsx data (deferred; done after the app is finished).

## Constraints
- Deploy to the user's personal GitHub, not the currently logged-in account. No push/remote without explicit user action.
- Max 3 sets typical (allow adding more).
- UI copy in English (artifact language default); exercise names are user data (Spanish).
- Data model must stay stable so the later xlsx import is a pure mapping script.

## Data model
`SetEntry { id (uuid), date (YYYY-MM-DD), dayKey (mon..fri), exercise, setNumber, side ('both'|'left'|'right'), weight, unit ('kg'|'lb'), reps, rir?, note?, createdAt, updatedAt, deleted? }`

## Default day templates (from xlsx, editable in-app)
- mon PUSH: Press plano, Press inclinado mancuernas, Press militar mancuernas, Aperturas / cruce en polea, Vuelos sentado (deltoides post.), Press francés barra W, Tríceps barra W, Abs
- tue PULL: Pull over, Jalón agarre neutro, Remo gironda, Remo T, Vuelos posteriores, Curl martillo, Curl inclinado mancuernas, Dominadas con lastre
- wed SQUAT: Sentadilla libre, Prensa, Extensiones cuádriceps, Sillón isquios, Aductor, Gemelos, Elevaciones laterales unilateral sentado, Abs
- thu UPPER: Press inclinado con barra, Remo libre, Jalón unilateral, Aperturas polea, Tríceps en polea trasnuca, Francés sentado, Curl de bíceps, Bíceps en polea, Abs
- fri HAMSTRING: Curl femoral, Peso muerto, Sillón cuádriceps, Abductor, Elevaciones laterales en polea, Gemelos

## TDD
- Mode: off (source: no project/session TDD configuration). Ordinary functional checks still apply.
- Runner: vitest (`npm test`), plus `npx tsc --noEmit` and `npm run build`.

## Delivery
- Branch: `feat/gym-tracker-pwa`. Work-unit commits per task, Conventional Commits, no AI attribution.
- Forecast: > 400 authored lines total. Strategy: ask-on-risk; no remote exists yet, so the chain/PR strategy is asked before the first push.
- RDD: off (global) — no native review.

## Tasks
- [x] T1 Scaffold (Vite + React + TS + vitest + vite-plugin-pwa) + domain: SetEntry, unit conversion, stats (e1RM Epley, top set per session, weekly volume, PRs) with unit tests. Route: delegated.
- [x] T2 Local persistence: IndexedDB repository, sync outbox store, day templates (seeded, editable), exercise catalog with autocomplete source. Route: delegated.
- [x] T3 Logging UI: pick day (defaults to today), exercises prefilled with last session values, +/- steppers, add set, kg/lb toggle per exercise (remembered), unilateral toggle (left/right), swap/add exercise with autocomplete, edit/delete set. Route: delegated.
- [x] T4 Google Sheets sync: Apps Script (token-protected doGet list / doPost upsert+delete), client sync adapter (outbox flush on save/online/focus, pull+merge last-write-wins), settings screen (URL + token), sync status. Route: delegated.
- [x] T5 History + Progress UI: per-exercise charts (top weight and e1RM in kg over time), PR list, weekly volume. Route: delegated.
- [x] T6 PWA polish + deploy: manifest, icons, iOS meta/safe areas, GitHub Pages workflow, README with Apps Script + install setup. Route: delegated.
- [x] T8 Visual redesign: minimal Apple/Vercel aesthetic. Route: delegated.
- [x] T9 Fix data integrity and sync findings F1–F12. Route: delegated.
- [x] T10 Fix security findings S1–S9. Route: delegated.
- [ ] T11 Fix UI findings U1–U18. Route: delegated.
- [ ] T12 Cleanup items from the review. Route: delegated.
- [ ] T7 (deferred) Import historical xlsx data.

## Acceptance criteria
- Logging a set takes a few taps; works offline; syncs when online.
- kg/lb and unilateral recorded per set; stats normalize to kg.
- Data visible in the Google Sheet (one row per set).
- `npm test`, `tsc --noEmit`, `npm run build` pass.

## Progress / evidence
- 2026-12-01: repo created at ~/Desktop/gym-tracker, branch feat/gym-tracker-pwa (initial commit a37a855).

- T1 done, commit 51067c3: `npm test -- --run` 2 files / 18 tests passed; `npx tsc --noEmit` clean; `npm run build` OK (PWA sw generated). Domain in src/workout/domain (types, units, stats, dates, defaults).
- T2 done, commit 23eb504; T3 done, commit 0f259bb (see git log).
- T4 done, commit d44eac2 (route: delegated, single writer): `npm test -- --run` 9 files / 66 tests passed; `npx tsc --noEmit` clean; `npm run build` OK (PWA sw generated). Not verified: the Apps Script itself against real Google services (cannot be deployed from here; only its pure merge/row-mapping functions are unit-tested by evaluating `apps-script/Code.gs`), and the UI on a device.
  - Files: `apps-script/Code.gs` + `apps-script/README.md` (user setup), `src/workout/application/syncService.ts`, `src/workout/infrastructure/appsScriptGateway.ts`, `src/ui/settings/SyncSettings.tsx`, `src/ui/shared/SyncIndicator.tsx`; IndexedDB schema bumped to v2 (`meta` store for sync config/cursor).
  - Decisions: conflicts are last-write-wins on `updatedAt` (equal = no-op, so retries are idempotent); deletes are tombstones; the pull cursor is the server-stamped `syncedAt` column (not the client `updatedAt`) so clock skew between devices cannot hide rows; changing the Apps Script URL resets the cursor and re-queues every local set; the Sheet is a read-only view (manual edits there are not synced back).
- T5 done, commit ba5d883 (route: delegated, single writer): `npm test -- --run` 10 files / 72 tests passed; `npx tsc --noEmit` clean; `npm run build` OK. Domain additions in `stats.ts` (exerciseSeries, exerciseRecords, exercisesByUsage, groupSessions) with tests in `progress.test.ts`. Charts are hand-rolled dependency-free SVG (no chart library added); Progress screen is lazy-loaded (5.5 kB chunk, main bundle 179.5 kB / 58.4 kB gzip). History edits reuse SetForm + workout.updateSet/deleteSet. Not verified on a device.
- T6 done, commits a03b3d3 (pwa/iOS/base) and 24c9482 (workflow + README) (route: delegated, single writer): `npm test -- --run` 10 files / 72 tests passed; `npx tsc --noEmit` clean (added @types/node for vite.config); `npm run build` OK and `VITE_BASE=/gym-tracker/ npm run build` OK: dist manifest start_url/scope and index.html icon/asset links use `/gym-tracker/`. Icons rendered from `public/icon.svg` with `scripts/generate-icons.sh` (sips). Not verified: the workflow on GitHub, install/safe areas on a real iPhone.
- T8 done, commit d9fcc68 (route: delegated, single writer; trigger: 2+ non-trivial UI files): `npm test -- --run` 10 files / 72 tests passed; `npx tsc --noEmit` clean; `npm run build` OK (CSS 12.8 kB, main 181.9 kB / 59.0 kB gzip, PWA sw generated). About 670 added / 415 removed authored lines, above the 400-line heuristic because the stylesheet was rewritten as one coherent token-based system (part of the count is re-indentation from wrapping markup in list groups).
  - Visual layer only (`src/ui`, `index.html`, `public/icon.svg` + regenerated PNGs, manifest colors in `vite.config.ts`); no domain, application, infrastructure, sync or schema changes; no new dependencies.
  - Decisions: one inverted monochrome accent (white on black in dark, black on white in light) instead of a hue; semantic green/amber/red only on the sync dot, delete and errors; inset-grouped lists instead of bordered cards; steppers stacked full-width with a 40px value; charts mark only the latest point and highlight the current week's bar; template titles shown in sentence case on the Log title (stored data untouched); new `src/ui/shared/icons.tsx` (hand-written 1.5px line icons).
  - Checked with headless Chrome at 390x844 in dark and light (Log, set edit, picker, History, Progress, Settings) using seeded local data. Not verified: a real iPhone (safe areas, backdrop blur, pressed states). Open point: `apple-mobile-web-app-status-bar-style` is still `black-translucent` from T6, which draws white status-bar text; in light mode that sits on a light background and should be checked on the device.

## Next step
Smoke test on device (including the T8 redesign in light and dark), then push to personal GitHub; T7 import deferred.

- 2026-12-01: all commits re-authored to tomasferreyra01 <tomasferreyra62@gmail.com> before first push; hashes above predate the rewrite (map by commit subject). Publishing to github.com/tomasferreyra01/gym-tracker (public) with GitHub Pages via Actions.

- T9 done on branch `fix/review-2026-12-01` (route: delegated, single writer; trigger: 2+ non-trivial files), commits bc7023f (apps-script), 4de5189 (sync/storage), e7ed6b1 (ui). `npm test -- --run` 11 files / 92 tests passed; `npx tsc --noEmit` clean; `npm run build` OK; `VITE_BASE=/gym-tracker/ npm run build` OK. Regression tests for F2, F3, F6 and F7 were written first and observed failing on the old code (4 failed / 72 passed) before the fixes. Headless Chrome smoke on the production build (390x844): Log renders today's template, a double tap on "Add set" stores one set, History shows it, switching tabs keeps the open exercise. About 1,030 added / 240 removed lines, above the 400-line heuristic: twelve findings across server, storage, sync and UI, more than half of it tests. Not verified: `Code.gs` against real Google services (pure functions only), a real iPhone.
  - F1 fixed: `useToday` re-reads the local date at midnight and on visibilitychange/focus/pageshow; the chosen day is remembered per date, so it resets only when the date changes.
  - F2 fixed: `SetRepository.update`/`softDelete` stamp `max(now, stored + 1)` inside one transaction; `applyOps` returns `current` (the stored record of every op refused as stale) and the client applies it with `applyRemote`.
  - F3 fixed: `SetRepository.append` computes `setNumber` inside the write transaction; `useAction` allows one save/delete at a time and disables the form buttons.
  - F4 fixed: screens stay mounted (inactive ones are `hidden`) and reload on `dataVersion`/activation instead of remounting; per-tab scroll position is restored; the day defaults to the `dayKey` of the sets already logged today.
  - F5 fixed: pulls take the script lock; `nextSyncedAt` = `max(now, latest stamp + 1 ms)`; changed rows are written per run of adjacent rows plus one append block.
  - F6 fixed: sync runs and `saveConfig` go through one queue; timers are cancelled on save; `SyncStateRepository.switchRemote` stores the new config and re-queues every set in one transaction (replaces `requeueAll`).
  - F7 fixed: `OutboxEntry` is `{ id, seq }` with a persistent counter in `meta`; IndexedDB v3 migration renumbers pending entries in `queuedAt` order (test: v2 -> v3 keeps sets, sync state, prefs and outbox order). `OutboxEntry.op` was removed here (it was a T12 cleanup item).
  - F8 fixed: an unreadable stored `updatedAt` counts as older than anything; rows without a usable `syncedAt` are stamped on pull; the client counts invalid rows (`ignoredRows`, shown in Settings) instead of dropping them silently. The cursor still advances past invalid rows (otherwise every later pull would be a full pull).
  - F9 fixed: `openGymDb` handles blocked/blocking/terminated; `createDbSource` reopens after the connection is lost; failed writes and unhandled rejections surface in an app-wide banner (`src/ui/notices.ts`).
  - F10 fixed: `navigator.storage.persist()` is requested at startup (best effort).
  - F11 fixed: delete ops carry the full record; the server stores a tombstone row for ids it has never seen.
  - F12 fixed: gateway timeout 60 s, default batch 50.
  - Also done while rewriting `LogScreen.reload`: stale responses are ignored (U17).

- T10 done on branch `fix/review-2026-12-01` (route: delegated, single writer), commits d3efb3d (sync protocol v2, server validation, client hardening), c4db835 (ci), d940665 (gitignore), de8e1d3 (CSP, referrer, README). `npm test -- --run` 12 files / 136 tests passed; `npx tsc --noEmit` clean; `npm run build` OK; `VITE_BASE=/gym-tracker/ npm run build` OK (asset, manifest and registerSW links use `/gym-tracker/`). Above the 400-line heuristic for the same reason as T9 (mostly tests and README). Not verified: `Code.gs` against real Google services; the workflow on GitHub; a real sync through the CSP (no deployment available from here, see S7).
  - **Protocol change (action required):** the app now speaks protocol version 2. `Code.gs` must be pasted again and deployed as a **New version of the existing deployment** (same URL). Until then the app shows "The Apps Script is out of date" and keeps sets queued on the device. A `SYNC_TOKEN` shorter than 24 characters must be replaced (`openssl rand -base64 32`); replacing it is advisable anyway because the old protocol put it in URLs.
  - S1 fixed: `invalidField`/`cleanSet` validate the full shape (real numbers in ranges, enums, date pattern, id `[A-Za-z0-9_-]{1,64}`, exercise <= 100, note <= 500, timestamps within 0..now+1d); invalid ops are left out and returned in `rejected` so they never block a batch; only known fields are stored; id-keyed maps have no prototype; text columns are formatted before in-place writes (done in T9). Server ranges are wider than the app's inputs on purpose so existing local data is not refused. The client acknowledges refused sets and lists them in Settings ("Not accepted").
  - S2 fixed: pull and ping are POST with the token in the body; `doGet` returns only "this endpoint only accepts POST". Every response carries `v`, and the client refuses another version (the old script answers `ok` to requests it does not understand).
  - S3 fixed: body > 200,000 characters refused before `JSON.parse`; at most 500 ops per request (the app sends 50). Authentication still happens after parsing because the token is in the body; the size cap bounds what an anonymous caller can make the script parse.
  - S4 fixed: SHAs resolved with `gh api repos/actions/<repo>/git/ref/tags/<tag>` (all five tags are lightweight, pointing straight at commits) and matched to their exact releases: checkout v4.4.0, setup-node v4.4.0, upload-pages-artifact v3.0.1, deploy-pages v4.0.5. Top-level `contents: read`; `pages`/`id-token` only on the deploy job; `cancel-in-progress: false`; `persist-credentials: false` on checkout. `actions/configure-pages` was removed: its outputs were unused and it was the only build step needing a Pages permission.
  - S5 fixed: `.gitignore` covers `*.xlsx`, `*.xls`, `*.csv`, `.env`, `.env.*` (none were tracked).
  - S6 fixed: `syncUrlProblem` allows only `https://script.google.com` (no port, no credentials); enforced in the gateway before any request and in `saveConfig`.
  - S7 fixed: `<meta name="referrer" content="no-referrer">` in `index.html`; CSP `<meta>` injected by a build-only Vite plugin (the dev server needs inline scripts and a WebSocket). Checked in headless Chrome on `vite preview`: zero violations while loading, logging a set and visiting all four tabs; service worker activated; a POST to `script.google.com` is not blocked by the policy; a request to another host is blocked by `connect-src`. Not verified end to end: the redirect to `script.googleusercontent.com` (listed in `connect-src` because redirects are checked). `style-src` keeps `'unsafe-inline'` so `style` attributes keep working.
  - S8 fixed: `verifyToken` refuses a configured token shorter than 24 characters; README gives `openssl rand -base64 32`.
  - S9 fixed: `SyncError.permanent` (wrong token, unusable URL, HTTP 401/403/404, non-JSON answer, outdated script, server-flagged request errors) pauses retries and automatic triggers (`autoSync`) until the settings are saved or the user taps "Sync now"; Settings shows "Stopped".
  - No fix (as agreed): shared github.io origin and the build-time `npm audit` advisories, both now documented in README "Security notes" (`npm audit --omit=dev` reports 0); constant-time compare.

## Next step (review fixes)
T11 (UI findings) and T12 (cleanup) on the same branch; then redeploy `Code.gs` as a new version, device smoke test, push. Notes for T11/T12: `OutboxEntry.op` and `requeueAll` are already gone; U17 is already fixed in `LogScreen`; `Code.gs` already writes adjacent rows in one `setValues` (the remaining cleanup there is `recordToRow` flattening formulas in unknown columns); screens now receive `active`/`dataVersion` props and must not be remounted with `key`; the production CSP forbids inline scripts and any network host other than the app origin and the Apps Script hosts.
