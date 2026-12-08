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
- UI copy in English like the rest of the app. No new dependencies.

## TDD
- Mode: off (source: no project/session TDD configuration, same as previous feature docs).
- Runner: vitest (`npm test -- --run`), plus `npx tsc --noEmit` and `npm run build`.

## Delivery
- Branch `feat/sign-in-screen`, work-unit commits, one final merge to main (same chain strategy as the previous feature: `feature-branch-chain`). Forecast ~350–450 authored lines.

## Tasks
- [x] T1 Sign-in screen + mandatory gate (component, styles, gate in App, flows moved from AccountSettings, pure logic tests, README note). Route: delegated writer (2+ non-trivial files, preparation read).
- [ ] T2 Real-device check on the Vercel preview (first open shows sign-in, code autofill/paste, offline reopen stays signed in, sign out returns to the screen).

## Progress
- 2026-12-08: doc created, branch `feat/sign-in-screen`. Next: T1. Next feature after this: Strava/Garmin.
- 2026-12-08 T1 written (route: delegated writer; trigger: 2+ non-trivial files + preparation read): d09e753 `feat(auth): add mandatory sign-in screen` (13 files, +439/-168; gate.ts `gateDecision`, `session-pending` account state, `useSignIn` hook moved from AccountSettings, SignInScreen with 6 boxes over one `one-time-code` input, Brand/Ambient shared, AccountSettings signed-in only). Writer: tsc clean, 24 files / 376 passed, build OK. Parent spot check: 376/376, index == HEAD. Assess: risk high, RDD off → independent read-only review: fix first. Confirmed blocking: supabase-js emits ('INITIAL_SESSION', null) when the stored session fails to load offline (GoTrueClient.ts:4423-4436) → gateway calls listener(undefined) → signed-out → offline user locked out. Should-fix: hung refresh = endless Loading; sign-out SyncError lost on unmount. Nits: maxLength truncates pasted "123 456"; disabled input drops iOS keyboard after a wrong code; Cancel keeps allowDiscard. Verified OK: discard/unsynced guards behave as before. One bounded correction sent to the same writer.
- 2026-12-08 T1 correction (same writer, one bounded pass): e376077 `fix(auth): keep stored sessions open offline and tighten sign-in` (8 files, +121/-21): gateway drops ('INITIAL_SESSION', null) and flags explicit SIGNED_OUT; account service never downgrades loading/session-pending without it; 4 s startup timeout → session-pending; sign-out SyncError shown via notices; no maxLength on the code input; readOnly instead of disabled while busy; Cancel resets allowDiscard(0). Writer: tsc clean, 380/380, build OK; both blocking-fix tests observed failing with the guards reverted. Parent spot check: 380/380, index == HEAD, gateway diff read. Not verified: rendered UI, iOS autofill/keyboard, real offline cold start → T2. Fixes 3-6 untested (no DOM tests).
