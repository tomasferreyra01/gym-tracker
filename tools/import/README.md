# History import (xlsx → Google Sheet → app)

Loads the training history kept in the `RUTINA GYM 2026.xlsx` spreadsheet into Gym Tracker. It
pushes the sets to your Apps Script exactly as the app does, and the app then pulls them.

Needs Python 3 and Node, nothing to install. Run everything **in your own terminal**: the token
must never be pasted into a chat, a file in this repository, or a command argument.

## Steps

From the repository root:

```sh
# 1. Build the records (prints a summary; writes tools/import/out/import.json)
python3 -I tools/import/build.py "/path/to/RUTINA GYM 2026.xlsx"

# 2. Check them against the real server code
node tools/import/validate.mjs

# 3. See what would be sent (sends nothing)
python3 -I tools/import/push.py

# 4. Send
read -rs GYM_SYNC_TOKEN && export GYM_SYNC_TOKEN      # paste the token, Enter (not echoed)
export GYM_SYNC_URL='https://script.google.com/macros/s/…/exec'
python3 -I tools/import/push.py --send
unset GYM_SYNC_TOKEN GYM_SYNC_URL
```

The URL and token are the ones from the app's Settings (see `apps-script/README.md`).

5. On the phone: **Settings → Sync now**. The app pulls the history from the Sheet.

## What to expect

- `push.py --send` prints one line per batch: `applied` (new rows), `skipped` (already in the
  Sheet), `rejected`. It stops at the first batch that fails or has a rejected record.
- **Running it again is safe.** Every set has a fixed id (derived from its cell in the
  spreadsheet) and a fixed `updatedAt`, so a second run reports everything as `skipped`. If it
  stopped halfway, fix the problem and run it again.
- A set you edit or delete in the app after the import keeps your change: the import is older.
- The token is only sent over HTTPS to `script.google.com`, and neither it nor the URL is printed.

## Files

| File | What it does |
|---|---|
| `parse.py` | Reads the xlsx (two column groups per sheet) into session blocks, raw values only |
| `build.py` | Applies every decision (tables at the top of the file) and writes `out/import.json` |
| `validate.mjs` | Runs `apps-script/Code.gs` validation over every record, plus sanity checks |
| `push.py` | Sends the records in batches of 200; dry run by default |

`out/` is personal data and is git-ignored. The repository is public: never commit it, nor the
spreadsheet.

## Decisions applied by `build.py`

- **Dates:** the header date is the training day. Exceptions: early HAMSTRING headers
  ("Semana del lunes") move to that Friday; eight typos or repeated dates are corrected
  (`DATE_FIXES`); one block without a header is dated 29/05 (`UNDATED_BLOCKS`).
- **Names:** spelling variants are merged into one exercise (`NAMES`); the variant word (hack,
  smith, sentado, cerrado…) is kept in the set's note, next to the note written in the sheet.
- **Units:** kg unless the exercise is a cable stack marked in pounds (`LB_FROM`). Some machines
  were used on both kinds of stack, so a weight threshold decides.
- **Sets:** only sets with both weight and reps are imported, renumbered 1..n per exercise.
  Identical copy-pasted sessions are imported as written.
- **Typos:** Jalón 13 → 130 lb; Aductor 40×50 → 40×10; "Dominadas c/ lastre" 135 on 16/09 is a
  Jalón agarre neutro in lb; Press inclinado con barra was written per side on its first two weeks
  and is doubled (bar not counted); four loose sets carried over from another row are dropped.
- **Time:** each session is stamped at 12:00 (Buenos Aires), one second per set, so History shows
  the right order and no session duration.

To change a decision, edit the table in `build.py`, rebuild and validate. Records already pushed
keep their ids, but they are only replaced on the server if `IMPORT_UPDATED_AT` is raised too.
