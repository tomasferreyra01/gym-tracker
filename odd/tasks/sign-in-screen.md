# Mandatory sign-in screen

Locator: `odd/tasks/sign-in-screen.md` · Engram mirror: `odd/sign-in-screen/tasks`

## Objective
A first-run, full-screen sign-in (email → 6-digit code) that gates the app: nobody uses Liftrack without an account. Settings → Account keeps only the signed-in view and sign out.

## Problem / why
- Today sign-in is a section inside Settings; a new user lands on the Log screen, never learns an account exists, and logs sets that stay on that device only.
- The app is being shared with friends: the account must be the obvious first step.

## Scope (authorized, user 2026-12-08: "obligatorio, dale armalo")
- Full-screen sign-in screen in the app style (ambient glow, Liftrack brand), two steps: email, then code.
- Code entry rendered as 6 digit boxes over one real input (`autocomplete="one-time-code"`, numeric, paste works), resend with cooldown, change email.
- Gate in `App`: while signed out show only the sign-in screen; while the stored session is being restored show the loading state (no flash of the sign-in screen); a stored session keeps working offline.
- Move every sign-in-time flow out of AccountSettings into the screen (including the different-owner / unsynced-sets confirmation); AccountSettings keeps signed-in info and sign out (with its unsynced warning).
- Out of scope: Strava/Garmin (next feature), password or OAuth logins, changing auth backend.

## Constraints
- Keep the auth/sync contracts from `supabase-accounts-sync.md` (owner adopt/replace/clear guarded by the unsynced count; never wipe unsynced sets silently).
- When Supabase is not configured (no env, e.g. local dev without `.env.local`), no gate: app works as today.
- UI copy: Spanish (Rioplatense voseo, same voice as the sign-in email) across the whole app (user, 2026-12-08: "Toda la app", after seeing the English sign-in screen on the preview). Code, comments, identifiers and commits stay English. No new dependencies.

## TDD
- Mode: off (source: no project/session TDD configuration, same as previous feature docs).
- Runner: vitest (`npm test -- --run`), plus `npx tsc --noEmit` and `npm run build`.

## Delivery
- Branch `feat/sign-in-screen`, work-unit commits, one final merge to main (same chain strategy as the previous feature: `feature-branch-chain`). Forecast ~350–450 authored lines.

## Tasks
- [x] T1 Sign-in screen + mandatory gate (component, styles, gate in App, flows moved from AccountSettings, pure logic tests, README note). Route: delegated writer (2+ non-trivial files, preparation read).
- [x] T3 Whole UI in Spanish (voseo) + center the sign-in card (preview showed it stuck top-left). Display strings only: no persisted value, id, stored exercise name, storage key or number parsing changes. Route: delegated writer (4+ files, preparation read).
- [x] T4 Settings account layout (user, 2026-12-08: "dale, armalo así"): one "Cuenta" section at the top of Settings with the email row and a one-line sync status row ("Sincronizado · hace 2 min", tap = sync now); pending count, rejected sets and errors only when present; "Cerrar sesión" (with its unsynced warning) moved to the bottom of Settings. Route: delegated writer (2+ non-trivial files).
- [x] T2 Real-device check on the Vercel preview (first open shows sign-in, code autofill/paste, offline reopen stays signed in, sign out returns to the screen).

## Progress
- 2026-12-08: doc created, branch `feat/sign-in-screen`. Next: T1. Next feature after this: Strava/Garmin.
- 2026-12-08 T1 written (route: delegated writer; trigger: 2+ non-trivial files + preparation read): d09e753 `feat(auth): add mandatory sign-in screen` (13 files, +439/-168; gate.ts `gateDecision`, `session-pending` account state, `useSignIn` hook moved from AccountSettings, SignInScreen with 6 boxes over one `one-time-code` input, Brand/Ambient shared, AccountSettings signed-in only). Writer: tsc clean, 24 files / 376 passed, build OK. Parent spot check: 376/376, index == HEAD. Assess: risk high, RDD off → independent read-only review: fix first. Confirmed blocking: supabase-js emits ('INITIAL_SESSION', null) when the stored session fails to load offline (GoTrueClient.ts:4423-4436) → gateway calls listener(undefined) → signed-out → offline user locked out. Should-fix: hung refresh = endless Loading; sign-out SyncError lost on unmount. Nits: maxLength truncates pasted "123 456"; disabled input drops iOS keyboard after a wrong code; Cancel keeps allowDiscard. Verified OK: discard/unsynced guards behave as before. One bounded correction sent to the same writer.
- 2026-12-08 T1 correction (same writer, one bounded pass): e376077 `fix(auth): keep stored sessions open offline and tighten sign-in` (8 files, +121/-21): gateway drops ('INITIAL_SESSION', null) and flags explicit SIGNED_OUT; account service never downgrades loading/session-pending without it; 4 s startup timeout → session-pending; sign-out SyncError shown via notices; no maxLength on the code input; readOnly instead of disabled while busy; Cancel resets allowDiscard(0). Writer: tsc clean, 380/380, build OK; both blocking-fix tests observed failing with the guards reverted. Parent spot check: 380/380, index == HEAD, gateway diff read. Not verified: rendered UI, iOS autofill/keyboard, real offline cold start → T2. Fixes 3-6 untested (no DOM tests).
- 2026-12-08 T3 written (route: delegated writer; trigger: 4+ files + preparation read): 63a1fbf `fix(ui): center the sign-in screen` (+23/-3; `main.signin` reset width/margin/padding, dvh min-height, safe areas, shared LoadingScreen) and 071217e `feat(ui): translate the interface to spanish` (49 files, +306/-295, above the 400 heuristic because ~140 strings in 30 files plus their test assertions). Side labels L/R → I/D (display only; `Side` stays left/right) with `compareLabels` ranking both/left/right independent of letters. Parent: c804ddb `fix(pwa): name the home screen app Liftrack` (apple-mobile-web-app-title was "Gym"); a fix capitalizes the es-AR weekday in the Log header. Writer: tsc clean, 380/380, build OK. Assess: risk high, RDD off → independent read-only review: fix then ship, no blocking (no persisted/wire/parse changes, compareLabels order verified incl. I2 < I10, voseo consistent, tab labels fit at 320px). Accepted as is: banner above the sign-in screen adds a short scroll (rare); server-supplied error text stays English; `lastError` saved before the change shows English until the next sync. Not verified: rendered UI → T2.
- 2026-12-08 UI polish from the preview (inline, 3 files): 0734467 `fix(ui): space the import form and give routine delete a button` (`.stack-form` gap; "Borrar <rutina>" is a full-width `danger` button). Resend cooldown kept at 60 s: Supabase's default per-user OTP interval (docs: auth-email-passwordless); a shorter client timer would only surface rate-limit errors.
- 2026-12-08 T4 written (route: delegated writer; trigger: 2+ non-trivial files): 9193b39 `feat(ui): group account and sync at the top of settings` (8 files, +224/-102: AccountSection top with email + one tappable sync row, `syncRowView` + `relativeTime` es-AR pure helpers with tests, extra rows only when present, SignOutSection at the bottom via `useSignOut`). Assess: risk high, RDD off → independent read-only review: fix then ship, no blocking (sign-out flow line-by-line identical, every SyncPhase mapped). Correction 8897c46 `fix(ui): quieter sync row and keep sync visible offline` (+59/-21: phase-only hidden `role="status"` instead of aria-live on the 30 s-ticking text, sync rows also in session-pending, `aria-disabled` while syncing, RefreshIcon with reduced-motion-safe spin, "Email" label, shared `useNow`). Writer: tsc clean, 25 files / 389 passed, build OK. Parent spot check: 389/389, index == HEAD. Not verified: rendered UI → T2.
- 2026-12-08 T2 verified by the user on the iPhone preview ("todo ok"): sign-in first, code entry, wrong code, offline reopen, sign out, Spanish UI and Settings layout. Merged to main (fast-forward) and pushed on user request. Next feature: Strava/Garmin.
