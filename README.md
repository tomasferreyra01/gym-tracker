# Gym Tracker

Mobile-first PWA to log gym sets in a few taps and see your progress over time. It replaces a
weekly-matrix spreadsheet: one record per set, kg/lb per set, left/right for unilateral work.
Data lives on the device (IndexedDB, works offline) and is optionally copied to a Google Sheet.

Screens: **Log** (pick a day, prefilled from your last session, +/- steppers), **History**
(sessions by date, tap a set to edit or delete), **Progress** (top weight and estimated 1RM over
time, records, weekly volume), **Settings** (day templates, sync).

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
Icons are generated from `public/icon.svg` with `scripts/generate-icons.sh` (macOS `sips`).

## Deploy to GitHub Pages

1. Push the repository to GitHub (the default branch must be `main`).
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Every push to `main` runs `.github/workflows/deploy.yml`: tests, then a build with
   `VITE_BASE=/<repo-name>/`, then deploy. The site is at `https://<user>.github.io/<repo-name>/`.

## Install on iPhone

Open the site in **Safari** → **Share** → **Add to Home Screen**. It then opens full screen and
works offline.

## Sync to Google Sheets (optional)

Follow [apps-script/README.md](apps-script/README.md), then paste the URL and token in
**Settings** in the app. The Sheet is a read-only view of your data (one row per set); edits made
in the Sheet are not synced back.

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
`infrastructure` (IndexedDB, Apps Script gateway), `src/ui` (React screens).
