# Supabase accounts and sync

Locator: `odd/tasks/supabase-accounts-sync.md` · Engram mirror: `odd/supabase-accounts-sync/tasks`

## Objective
Let each person have their own account (email + 6-digit code) and keep their training history in Supabase, so the app can be shared with friends and data survives device/origin changes.

## Problem / why
- Sync today needs a personal Apps Script + Sheet + token per user: unusable for friends.
- Data lives only in the origin's IndexedDB; a new origin (Vercel, Safari vs home-screen PWA) starts empty.
- The Strava/Garmin integration (next feature) needs a backend for OAuth and per-user tokens.

## Scope (authorized)
- Supabase schema for sets with per-user RLS and push/pull RPCs reproducing the current sync contract.
- Email OTP login (6-digit code typed inside the PWA, never a link: on iOS a link opens Safari, whose storage is separate from the installed PWA).
- Supabase sync gateway behind the existing `SyncGateway` port; local data owned by the signed-in user.
- Hosting on Vercel (`https://liftrack.vercel.app`), env vars for the Supabase URL and publishable key, CSP update.
- Later in this feature: optional one-way backup to the Apps Script Sheet.

Out of scope: Strava (separate feature), syncing routines/weekly order/plans/prefs (still device-local, same as today; revisit after parity).

## Constraints (from the sync-layer map)
- Only `SetEntry` rows sync. LWW on client `updatedAt` (strict `>`), equal = no-op, stale push returns the stored row in `current`, invalid rows go to `rejected`, a delete carries the full record so an unknown id stores a tombstone.
- Pull cursor must be a server stamp that is monotonic in commit order per user (serialize each user's writes, e.g. `pg_advisory_xact_lock` on the user id inside the push RPC).
- `SyncConfig {url, token}` drives `isConfigured`, `saveConfig`, `switchRemote` and the Settings UI: it must be generalized to a session.
- The local IndexedDB is not user-scoped: record the owner; a different user signing in must not upload or see the previous user's sets.
- Keep IndexedDB name `gym-tracker` and localStorage keys (renaming loses data).
- Publishable key is public (RLS protects data). Never commit or ask for the service-role key or DB password.

## TDD
- Mode: off (source: no project/session TDD configuration, same as `gym-tracker-pwa.md`). Ordinary functional checks apply.
- Runner: vitest (`npm test -- --run`), plus `npx tsc --noEmit` and `npm run build`.

## Delivery
- Branch `feat/supabase-accounts`, one work-unit commit per task. Strategy: ask-on-risk → chain strategy `feature-branch-chain` (user, 2026-12-08; no one uses production yet, one final merge to main). Slices: S1 = T2 auth commit, S2 = T3 sync commit, S3 = T4/T5.
- Forecast: T1 ~250, T2+T3 ~900 (with tests), T5 ~200.

## Tasks
- [x] T1 Schema: `supabase/migrations/0001_sets.sql` — `sets` table (user_id default `auth.uid()`, all SetEntry fields, `sync_seq` server stamp), RLS (own rows only), `push_sets(ops jsonb)` RPC (validation like `Code.gs`, LWW, tombstones, per-user advisory lock, returns applied/rejected/current), `pull_sets(since bigint)` RPC; explicit grants to `authenticated` only. Setup notes in README. Route: delegated (preparation read of Code.gs rules + new SQL).
- [x] T2 Auth: `@supabase/supabase-js` client from `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`; auth service (request code, verify code, sign out, session state); sign-in screen (email → code) and account section in Settings. Route: delegated (2+ non-trivial files).
- [x] T3 Sync on Supabase: generalize sync config to a session, Supabase gateway implementing `SyncGateway` (push/pull/ping via RPC, error mapping: no session/expired → permanent "sign in"), local owner check (adopt local data on first sign-in, wipe on sign-out/other user), CSP `connect-src`, tests with a fake gateway/client. Route: delegated, same writer as T2.
- [x] T4 Data migration: user signs in on liftrack.vercel.app after pulling history from the Sheet; first sign-in uploads it. Verify row counts Sheet vs Supabase.
- [ ] T5 Optional one-way backup to the Apps Script Sheet (push only, never pull).

## User actions needed
- [x] Supabase project created (RLS auto-enable on, automatic API grants off).
- [x] Publishable key provided.
- [x] Project URL: `https://jozqoosnyrvcxjtnxunl.supabase.co`.
- [ ] Local `.env.local` (gitignored) with both values, for `npm run dev`.
- [x] Apply T1 SQL: applied in SQL editor 2026-12-08; check query: table 1, RLS on, 1 policy, 6 functions, anon cannot execute push_sets, authenticated can.
- [ ] Auth → Email: OTP template showing `{{ .Token }}`, code length 6; Site URL `https://liftrack.vercel.app`.
- [ ] Vercel env vars `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.

## Progress
- 2026-12-08: decisions recorded (Vercel + Supabase, Liftrack, email 6-digit code). Sync layer mapped. Next: T1.
- 2026-12-08 T1 written (route: delegated writer; trigger: preparation read of Code.gs + new SQL), commits 74973d6 (schema, RPCs, README setup) and 2f68d7e (ASCII digit class, `sets_to_json` stable). `npx tsc --noEmit` clean; `npm test -- --run` 18 files / 274 passed (unchanged code). SQL not executed locally (no Postgres). Independent read-only review (RDD off, tier high: security definer + RLS): no blocking defect; LWW, tombstones, rejected reasons, row shape and cursor match Code.gs/parseRemoteSet. Known divergences: integer-only timestamps, array `set` → reason `set`. Doubts: `sets_to_json` callable as RPC (pure, harmless); anonymous sign-ins would get `authenticated` (keep them disabled). T3 must send `since` as a number or omit it. Pending: apply in Supabase SQL editor and confirm it runs.
- 2026-12-08 T2+T3 written (route: delegated single writer; trigger: 2+ non-trivial files), commits 43ce8b0 (auth: account ports/service, supabase-js client, AccountSettings, CSP from env; +797/-22 without lockfile) and 283b511 (sync: config-less `SyncGateway`, `SyncIdentity`, Supabase gateway, owner adopt/replace/clear in IDB, Settings relabel, README; +755/-343, ~60% tests/docs). Writer: `npx tsc --noEmit` clean; `npm test -- --run` 21 files / 341 passed; `npm run build` OK without env; with example env the CSP connect-src includes the Supabase origin, no inline script. Bundle 243.5 → 468.7 kB (78.4 → 136.5 kB gzip, supabase-js). Parent spot check: tsc clean, 341/341 passed; writer left a stale git index (worktree == HEAD), reset with `git reset` (no file change). Both commits above the 400-line heuristic (auth + UI; port change + ownership); not split artificially. Not verified: real Supabase project, real device, React UI rendering (no UI tests). RDD off → tier high (auth, data wipe paths): independent review running. Writer-reported risks: 401 on transient refresh failure becomes permanent "Sign in again"; sets logged under an expired session are wiped if a different account signs in; no pull paging; OTP length fixed at 6.
- 2026-12-08 Independent review of 43ce8b0/283b511 (read-only): fix first. Confirmed: different-owner sign-in silently wiped unsynced sets; sign-out warning ignored rejected sets; sets logged between confirmation and wipe lost; transient refresh 401 became permanent; sign-in sync lost during a signed-out run. One bounded correction 176b25f `fix(sync): never wipe unsynced sets on account change` (+422/-60, half tests): wipes guarded inside the IDB transaction by a confirmed unsynced count (outbox + rejected), owner email stored, AccountSettings warns and asks "Delete N unsynced sets and continue", refresh-and-retry once before "Sign in again", badge label when paused, signed-out run keeps the rerun. Writer observed the guard and race regression tests failing with the fix reverted (7 and 1 tests). Writer: tsc clean, 358/358, build OK. Parent spot check: 21 files / 358 passed, index == HEAD. Caveats: sign-out ends the session before the guarded wipe (aborted wipe leaves user signed out with data kept); new UI paths not rendered. T2/T3 code-complete; pending: real Supabase + device test.
- 2026-12-08 Real test on the Vercel preview (feat/supabase-accounts): custom SMTP (Gmail app password) set up because the project only allows template edits with custom SMTP; Spanish branded template `supabase/templates/sign-in-code.html` pasted in Magic link/OTP and Confirm signup. First verify failed: project "Email OTP length" defaulted to 8 while the client accepts exactly 6 (field truncated) → set to 6 in the dashboard. Sign-in then succeeded; Sync "Up to date", last sync recorded, 0 pending. Header renamed to Liftrack (1490cda). Pending: confirm rows in Table Editor; T4 import from Sheet. UI nit seen: "Up to date" shown twice in the Sync section.
- 2026-12-08 T4 code (route: delegated single writer; trigger: preparation read + 2+ files): a37b333 `feat(sync): import training history from the google sheet` (+312/-2: one-shot importService over the Apps Script gateway, `importRecords` LWW + outbox enqueue in 500-row tx, tombstones for unknown ids skipped, token never stored, ImportSettings UI, README; sync keeps pushing after the round cap) and e71be8e `fix(ui): show the sync status once`. Writer: tsc clean, 365/365, build OK; round-cap regression test observed failing with the fix reverted. Parent spot check: 22 files / 365 passed, index == HEAD; branch pushed, Vercel preview build success. Tier medium (RDD off): writer self-verification + parent spot check. Pending: user runs the import on the preview and compares Sheet row count vs Supabase. Risk: unpaged Apps Script pull, 60 s timeout on a large Sheet.
- 2026-12-08 T4 verified on the real project: the preview import reported "Imported 2161 sets"; Supabase `select count(*) filter (where not deleted), count(*) from sets` = 2163 / 2163 (2161 imported + 2 test sets, no tombstones). Pending: delete the 2 test sets in the app; decide T5 (optional Sheet backup) and the final merge to main.
