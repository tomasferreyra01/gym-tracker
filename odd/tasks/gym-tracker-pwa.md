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
- [x] T11 Fix UI findings U1–U18. Route: delegated.
- [x] T12 Cleanup items from the review. Route: delegated.
- [x] T13 Design polish: "Gym Tracker" title, liquid glass, bordeaux-pink secondary accent, meaningful animations. Route: delegated.
- [x] T14 "Live dashboard" redesign: today summary hero, per-exercise sparklines and trends, rest timer, richer History/Progress; combined with the "depth and glass" direction (ambient accent glow, layered glass cards, bolder titles, zoom/fade screen transitions). Route: delegated.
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

- T11 done on branch `fix/review-2026-12-01` (route: delegated, single writer), commits a53367a (log, records, picker, storage v4) and f9cb5a8 (pwa). `npm test -- --run` 14 files / 156 tests passed; `npx tsc --noEmit` clean; `npm run build` OK; `VITE_BASE=/gym-tracker/ npm run build` OK; `dist/index.html` has one `<script type="module" src>` and no inline script. Headless Chrome on `vite preview` (390x844, seeded data): unit switch converts an adjusted draft and the unilateral toggle keeps it; a double tap logs one set; the edit form offers kg/lb; labels read 1, 2 after deleting set 1; the picker is `aria-modal`, locks the page and lists more than 8 names; Progress offers no "Create"; a bodyweight exercise shows "Most reps" and "Reps over time"; "Reset day" asks for a second tap; service worker active; zero CSP violations or console errors. About 1,000 added / 330 removed lines, above the 400-line heuristic: eighteen findings, a third of it tests. Regression tests were written with the fixes (TDD off; not observed failing first). Not verified: a real iPhone (status bar, keyboard over the sheet, scroll lock), the update-and-reload path against a real second deploy.
  - U1 fixed: `React.lazy` removed and the build emits a single script (`codeSplitting: false`), so no chunk can go missing after a deploy; the service worker is registered through `virtual:pwa-register` from the bundle (`src/ui/registerServiceWorker.ts`), reloads the page when a new version takes control and calls `registration.update()` when the app returns to the foreground; `ErrorBoundary` shows a reload screen instead of a blank page.
  - U2 fixed: `suggestNext` uses today's set with the same number on the other side first, then the last set today on the same side, then the previous session.
  - U3 fixed: `SetSuggestion` has no `rir`.
  - U4 fixed: the prefill no longer depends on the prefs object; the unit is read when the suggestion is made, the draft is converted on a unit switch, and numbers the user adjusted survive unit, unilateral and side changes until the set is logged.
  - U5 fixed: sets are labelled by position per side (`setLabels`, `nextSetLabel`), so a deleted middle set leaves no visible gap and "Add set N" counts the side being logged; a set moved to the other side is renumbered inside the write transaction (`SetRepository.update`). Stored numbers of other sets are not rewritten (no sync churn).
  - U6 fixed: a swap is stored as `swaps: [{ from, to }]` and shown where the replaced exercise was (right after it, if it already has sets and so stays visible); the new exercise is scrolled into view.
  - U7 fixed: `apple-mobile-web-app-status-bar-style` is `default`; `theme_color` removed from the manifest (one value cannot fit both schemes), the per-scheme `<meta name="theme-color">` tags remain. Not verified on a device.
  - U8 fixed: reps are whole numbers 1..100 and weight 0..1000 (`domain/limits.ts`), applied to typed values and steppers; `parseNum` accepts only digits with an optional decimal separator. Server limits unchanged (wider).
  - U9 fixed: "Most reps at a weight" is keyed and shown by the weight and unit as logged.
  - U10 fixed: `convertRounded` rounds loads lighter than two plate steps to 0.5 and never to zero (1 kg -> 2 lb).
  - U11 fixed: `exerciseRecords.mostReps`, `exerciseSeries.topReps`; a bodyweight exercise shows a "Most reps" record and a "Reps over time" chart; an exercise without sets shows "No sets logged for … yet".
  - U12 fixed: Return picks the typed name (existing spelling if any, else the new name; best match only where creating is off); before typing the picker lists up to 60 names, most logged first; Progress passes `allowCreate={false}`.
  - U13 fixed: "Reset day" turns into "Tap again to reset" for 4 s (`useConfirm`), no native dialog.
  - U14 fixed: the edit form has a kg/lb control. It relabels the number as typed (for a set logged under the wrong unit); it does not convert.
  - U15 fixed: `Sheet` sets `aria-modal`, keeps Tab inside, closes on Escape, returns focus to the opener, locks page scroll and follows `visualViewport` so the keyboard does not cover it.
  - U16 fixed: `setE1rmKg` is 0 above 12 reps (`E1RM_MAX_REPS`); such sessions leave a gap in the 1RM line instead of a point.
  - U17 already fixed in T9.
  - U18 fixed: plans are keyed by date and day template (IndexedDB v4 migration; an old plan goes to the template its date's sets were logged under, else the weekday's; test: v3 -> v4).
  - Decision: the page reloads as soon as a new version takes control, as requested. Update checks happen at launch and on return to the foreground, so a set being typed at that moment could lose its unsaved numbers (logged sets are never affected).

- T12 done, commits 919e590 (apps-script), 621af90 (jsdom), 8dcd645 (dead code); part of it landed in T9 and in a53367a. `npm test -- --run` 14 files / 153 tests passed (tests of removed functions deleted, one added); `npx tsc --noEmit` clean; `npm run build` OK. No protocol change (`PROTOCOL_VERSION` stays 2), but `Code.gs` changed, so it must be pasted again on the next redeploy.
  - Removed: `detectPRs`, `topSetPerExercisePerDate`/`TopSet`, `removeFromSession`, `jsdom`; `exerciseSetsOn` is internal and `getSession` returns only the exercise list. `OutboxEntry.op` and `requeueAll` went in T9. `isPR` was replaced by `prSetIds` in T13.
  - Shared `SetList` (rows + edit form) used by Log and History; History now trims the note like Log (in a53367a).
  - History titles come from the stored templates instead of a hard-coded `DAY_TITLE` (a53367a).
  - Template reset stores once (a53367a); `bySetOrder` replaces three copies of the sort; `suggestNext` comment rewritten; `nextSide` is a plain function; the exercise summary uses `fmtNum`.
  - `Code.gs`: `keepFormulas` rewrites a formula in a column the script does not know as the formula, not as its value (`getFormulas()` is read only before a write and only when such columns exist). Batched `setValues` was done in T9. Not verified against real Google services (pure function tested).

- T13 done, commits be75f72 (`prSetIds`) and 071a578 (ui). `npm test -- --run` 14 files / 156 tests passed; `npx tsc --noEmit` clean; `npm run build` OK (CSS 18.3 kB, one script 210.4 kB / 68.5 kB gzip); `VITE_BASE=/gym-tracker/ npm run build` OK; no inline script in `dist/index.html`. Screenshots at 390x844, dark and light, of Log (collapsed, expanded, after adding a set, editing), History, Progress, Settings and the picker sheet, taken with headless Chrome on `vite preview` with seeded data; zero CSP violations or console errors. No new dependency; the icon is unchanged. Not verified: a real iPhone (blur quality and performance of `backdrop-filter`, the floating tab bar against the home indicator), the animations in motion (screenshots are stills), `prefers-reduced-transparency` and the no-`backdrop-filter` fallback (CSS reviewed, not rendered).
  - Brand: "Gym Tracker" wordmark (15px, "Gym" semibold, "Tracker" regular in secondary text, accent dumbbell mark) above every screen title.
  - Accent tokens: `--accent-2` `#A3385F` light / `#D45C85` dark (as specified; about 6.4:1 on white, 5.1:1 on the dark surface), `--accent-2-soft` 13% / 20% of it. Used for the active tab and its indicator, the hero chart line (top weight, or reps for bodyweight; the estimated 1RM stays neutral because it has gaps above 12 reps), PR rows and badges in Log, History and Progress, the new-set flash, focus rings and the syncing dot. Primary actions stay monochrome.
  - Glass tokens: `--glass` (tab bar) `rgba(38,38,42,.68)` dark / `rgba(255,255,255,.72)` light; `--glass-bar` (sticky bar) `rgba(0,0,0,.6)` / `rgba(245,245,247,.62)`; `--glass-sheet` `rgba(34,34,38,.84)` / `rgba(250,250,252,.88)`; `--glass-filter` `blur(24px) saturate(170%)` plus `brightness(.65)` in dark so bright content underneath does not wash out labels; `--glass-edge` (0.5px top highlight), `--glass-rim`, `--glass-sheen`, `--glass-shadow`; `--thumb` for segmented thumbs and active chips. All start solid and become translucent only inside `@supports (backdrop-filter)`; `prefers-reduced-transparency: reduce` puts them back to solid. Steppers and logged numbers sit on solid surfaces.
  - Motion (150-350 ms, `--ease-out` / `--spring`; the chart draw is 700 ms and the flash fade 900 ms): exercise expand/collapse (grid row 0fr -> 1fr with opacity, body kept mounted while closing), new set row slides in on an accent flash, a PR set pulses once, stepper number slides in from the direction of change, sliding tab indicator and segmented thumb, chart line draws left to right once and its last point pops in, bars grow, sheet slides up with a scrim fade, screen fade on tab change, press states on rows, buttons and tabs. One-off effects use the Web Animations API (`shared/motion.ts`) so they do not replay when a hidden tab is shown again. Everything is off under `prefers-reduced-motion`.
  - PR rule: a set is a record when it beats every earlier set of the exercise (estimated 1RM up to 12 reps, or reps for sets without weight); the sets of an exercise's first day are never records.
  - Size: about 330 added / 105 removed lines in the UI commit. The branch total since T10 is about 1,470 added / 590 removed.

## Next step (after T11–T13)
Redeploy `Code.gs` as a new version of the existing deployment (protocol still 2), smoke test on the iPhone in light and dark (status bar, floating tab bar, sheet over the keyboard, blur performance), then push. T7 import stays deferred. Engram mirror of this document: pending (the writer had no memory tools loaded).

- T14 done on branch `fix/review-2026-12-01` (route: delegated, single writer; trigger: 2+ non-trivial files), commits f1c6198 (domain, service, formats, tests) and ef87b97 (ui). `npm test -- --run` 16 files / 195 tests passed; `npx tsc --noEmit` clean; `npm run build` OK (CSS 27.2 kB, one script 226.7 kB / 73.5 kB gzip); `VITE_BASE=/gym-tracker/ npm run build` OK; `dist/index.html` has one `<script type="module" src>` and no inline script. Headless Chrome on `vite preview` (390x844, seeded data with a session in progress and a running rest timer), 19 checks passed: hero shows 6 of 24 sets and a running clock; the rest timer counts from its timestamp, restarts when a set is logged, survives a reload, stays on other tabs and turns accent at the target; rows show sparklines, trend glyphs and the done state; the comparison lists last time against today; History shows the week strip and session stats; the scrubber shows a tooltip; nothing animates under `prefers-reduced-motion`; under `prefers-reduced-transparency` the glow is gone and cards are solid; service worker active; zero CSP violations or console errors. Screenshots (dark and light) in the session scratchpad `screens-v3/`. About 1,430 added / 67 removed lines (300 of them tests), above the 400-line heuristic: the task is two design directions over four screens plus a new domain module; it was not split artificially. No new dependency, no IndexedDB change, no sync or `Code.gs` change. Not verified: a real iPhone (cost of the drifting glow and of the glass, the pill against the home indicator, the scrubber against page scroll), the animations in motion (stills only), `navigator.vibrate` (not available on iOS).
  - Log: a today hero (accent ring of sets done / planned with a soft glow, volume in kg or t with its change against last time, session clock, records today; numbers count up, the arc eases) and one card per exercise (status ring or check, name, `done/planned` and today's sets, PR badge, 60x20 sparkline, trend glyph). The open card lifts onto a near-solid surface and shows "last time vs today" per set above the set list.
  - Rest timer: a glass pill above the tab bar on every tab, started by each logged set (`mm:ss`, thin accent bar towards the target). At the target it pulses once, turns accent and vibrates where the device can. Tapping it opens the target presets (1:00 / 1:30 / 2:00 / 3:00), Reset and Dismiss. Start time and target live in `localStorage` (`gym-tracker.rest.*`), on the device only; the same target is in Settings ("Rest timer").
  - History: a seven-day strip (dot per trained day, today in the accent) and one card per session with template title, date, time, volume, sets and records above the set list.
  - Progress: a hero number (best estimated 1RM, heaviest when no session allows an estimate, most reps for bodyweight) with its growth over four weeks, then the existing records and charts; the line chart has a scrubber (touch or drag picks the nearest session; a glass tooltip beside the guide shows the date and values; it closes on the next touch outside).
  - Depth and glass: three large radial discs of the accent drift behind everything (28-40 s loops, transform only, opacity 0.22 dark / 0.13 light); cards are tinted translucent surfaces with a 0.5px specular top edge, a rim, a sheen and a shadow (`--card`, `--card-hero`, `--card-solid`, `--elev-1`, `--elev-2`); titles are 40px / 800 with -0.035em tracking; screens zoom-fade in (scale 0.98 to 1, 250 ms).
  - Decisions:
    - Planned sets: the number of sets of the exercise's previous session, 3 without one. The ring is capped at 100%; an exercise is done at `sets >= planned`.
    - Volume change is like for like: the sets done so far against the same number of sets of the same exercises in the previous session of the same day template, so a half-finished day does not read as a 60% drop. Exercises without a counterpart are left out. Up is accent, level and down are muted.
    - Trend: latest session against the one before, by the sparkline's metric; within 1% is flat. The sparkline is the estimated 1RM of the last 8 sessions, top weight when a session in the window has no estimate (all sets above 12 reps), most reps for bodyweight.
    - The session clock runs from the first set to now and freezes at the latest set after 45 minutes without one. The rest timer hides itself after 30 minutes. A History session shows a duration only when its timestamps span 1 minute to 6 hours.
    - The four-week delta compares the best value today with the best value as it stood 28 days ago (never negative; "No change" at zero; absent without data from back then).
    - Performance: cards do not use `backdrop-filter`. The glow is made of radial gradients (soft without any blur filter), so a translucent card over it looks like blurred glass at no blur cost. Blurred layers on screen stay at the status-bar strip, the sticky bar, the tab bar and the small rest pill (plus a sheet or the chart tooltip while open). The price: cards do not blur content scrolling under them, which only the fixed chrome needs. Only the session clock and the rest pill re-render each second; both stop while the page is hidden.
    - `getRecordSetIds` was replaced by `getDashboard`, which reads all sets once and returns the record ids with the summary and cards.

## Next step (after T14)
Smoke test T14 on the iPhone in light and dark (scroll smoothness with the glow, pill position, scrubber, rest pulse), redeploy `Code.gs` as a new version (protocol still 2), then push. T7 import stays deferred. Engram mirror of this document: pending (the writer had no memory tools loaded).
