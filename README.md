# Liftrack

Mobile-first PWA to log gym sets in a few taps and see your progress over time. It replaces a
weekly-matrix spreadsheet: one record per set, kg/lb per set, left/right for unilateral work.
Data lives on the device (IndexedDB, works offline). Signing in with an emailed 6-digit code backs it
up to your account and keeps it in sync across devices.

Screens: **Log** (pick a day, prefilled from your last session, +/- steppers), **History**
(sessions by date, tap a set to edit or delete), **Progress** (top weight and estimated 1RM over
time, records, weekly volume), **Settings** (weekly order, routines, rest timer, account, sync).
The interface is in Spanish (Rioplatense); code, comments and docs stay in English.

## Local development

```sh
npm install
npm run dev        # dev server
npm test -- --run  # unit tests (vitest)
npx tsc --noEmit   # type check
npm run build      # type check + production build in dist/
npm run preview    # serve dist/ locally
```

`VITE_BASE` sets the public base path (default `/`), e.g. `VITE_BASE=/gym-tracker/ npm run build`.
Icons are generated from `assets/icon-source.png` with `scripts/generate-icons.sh` (macOS `sips`).

## Deploy to GitHub Pages

1. Push the repository to GitHub (the default branch must be `main`).
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Every push to `main` runs `.github/workflows/deploy.yml`: tests, then a build with
   `VITE_BASE=/<repo-name>/`, then deploy. The site is at `https://<user>.github.io/<repo-name>/`.
4. On this repository GitHub records pushes but does not start the workflow from them, so publish
   with `npm run release` from a clean `main`: it runs the checks, pushes, starts the deploy
   workflow and waits until the site is live.

## Install on iPhone

Open the site in **Safari** → **Share** → **Add to Home Screen**. It then opens full screen and
works offline.

## Accounts and sync

Sign-in is the first screen and is mandatory whenever Supabase is configured (without it, the app works
without accounts, as in local dev). Enter your email, then the 6-digit code
we send (typed in the app, never a link, so it also works in the installed PWA). Signing in uploads
the history already on the device; **Settings > Account** shows who is signed in and has sign out; signing out removes the account's sets from the device (you are
warned first if some were not backed up yet). Signing in with a different account on the same
device replaces the previous account's local data.

The Google Sheet integration ([apps-script/README.md](apps-script/README.md)) is no longer the sync
remote. **Settings > Import from Google Sheet** brings its history into the app once: enter the
Apps Script URL and token, press Import. The sets are stored on the device and upload through the
normal sync (to your account if you are signed in, otherwise on your first sign-in). The URL and
token are used for that request only and are never saved. Sets the device already has in the same
or a newer version are kept; deleted Sheet rows are not imported. The script must be the current
`Code.gs`; very large Sheets are read in a single request that times out after 60 s.

## Supabase setup

Accounts and sync run on Supabase (one project, per-user data protected by row level security).

1. Apply [supabase/migrations/0001_sets.sql](supabase/migrations/0001_sets.sql): paste it in the
   dashboard **SQL Editor** and run it once, or use `supabase db push`. It creates the `sets`
   table and the `push_sets` / `pull_sets` functions; clients can only read their own rows and
   write through `push_sets`.
2. **Authentication > Emails**: the *Magic Link* / *Confirm signup* templates must show the code,
   not a link: use `{{ .Token }}` (6 digits). Set the OTP length to 6.
3. **Authentication > URL Configuration**: Site URL `https://liftrack.vercel.app`.
4. Set these environment variables (`.env.local` for development, project settings on Vercel):
   - `VITE_SUPABASE_URL`: the project URL.
   - `VITE_SUPABASE_PUBLISHABLE_KEY`: the publishable (anon) key. It is public by design; row
     level security is what protects the data.

Never commit the service-role key or the database password.

## Security notes

- **Sync secret.** The token is sent only in the body of HTTPS POST requests to
  `script.google.com` (never in a URL) and is stored in the app's IndexedDB on the device. The
  script validates every field it writes, caps request size and refuses tokens shorter than 24
  characters. Details: [apps-script/README.md](apps-script/README.md).
- **Content Security Policy.** The production build ships a `<meta>` CSP: scripts only from the
  app itself, network only to the app's origin and the Apps Script hosts. It is injected at build
  time (`vite.config.ts`), so `npm run dev` runs without it and `npm run preview` with it.
- **Shared origin on GitHub Pages (accepted risk).** A project site lives at
  `https://<user>.github.io/<repo>/`, and every other project site of the same user shares that
  origin, and therefore its storage: a page under another repository of the same account could
  read this app's data and token. Only publish code you trust on that account, or use a custom
  domain to give the app its own origin.
- **`npm audit`.** It reports moderate advisories in `glob`/`minimatch`, pulled in by
  `workbox-build` through `vite-plugin-pwa`. They run only at build time on trusted input, none
  ships to the browser (`npm audit --omit=dev` is clean), and the only fix on offer is a breaking
  downgrade, so they are left until upstream updates.
- **CI.** Actions in `.github/workflows/deploy.yml` are pinned to full commit SHAs and each job
  gets only the permissions it needs.

## Data model

One record per set (`src/workout/domain/types.ts`):

```
SetEntry { id (uuid), date (YYYY-MM-DD), dayKey (mon..fri), exercise, setNumber,
           side ('both'|'left'|'right'), weight, unit ('kg'|'lb'), reps, rir?, note?,
           createdAt, updatedAt, deleted? }
```

Stats normalize to kg. Estimated 1RM uses Epley: `weight * (1 + reps / 30)`. Deletes are soft
(tombstones) so they sync; conflicts are last-write-wins on `updatedAt`.

Code layout: `src/workout/domain` (pure logic), `application` (services and ports),
`infrastructure` (IndexedDB, Supabase and Apps Script gateways), `src/account` (sign-in), `src/ui`
(React screens).
