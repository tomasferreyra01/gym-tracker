# Google Sheets sync setup

The app stores everything on your phone and copies every set to a Google Sheet, so you can look
at your training from a computer. The link between the two is a small script that lives inside
your Sheet. Setup takes about five minutes and is done once, from a computer.

You will end up with two values to paste into the app: a **URL** and a **token**.

## 1. Create the Sheet

1. Go to <https://sheets.new> (signed in with the Google account that should own the data).
2. Give it a name, for example `Gym Tracker`.

You do not need to create any tab or header: the script creates a tab called `sets` on the first
sync.

## 2. Add the script

1. In the Sheet menu: **Extensions → Apps Script**. A new browser tab opens with a code editor.
2. Delete everything in the editor (`function myFunction() { … }`).
3. Open `Code.gs` (the file next to this README), copy **all** of it and paste it into the editor.
4. Click the save icon (or Ctrl/Cmd + S).

## 3. Choose a token

The token is a password shared between the script and the app. Anyone who has both the URL and
the token can read and write your gym data, so make it long and random (for example 30+
characters from a password manager). Avoid spaces.

1. In the Apps Script editor, click the gear icon **Project Settings** in the left sidebar.
2. Scroll to **Script Properties** → **Add script property**.
3. Property: `SYNC_TOKEN` — Value: your token.
4. Click **Save script properties**.

## 4. Deploy as a web app

1. Top right: **Deploy → New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. Fill in:
   - Description: anything, e.g. `gym sync`.
   - **Execute as: Me**
   - **Who has access: Anyone**
4. Click **Deploy**.
5. Google asks for permission the first time: **Authorize access** → pick your account. You may
   see "Google hasn't verified this app" — that is expected for your own script: click
   **Advanced → Go to (project name) (unsafe)** → **Allow**.
6. Copy the **Web app URL**. It looks like `https://script.google.com/macros/s/AKfy…/exec`.

"Anyone" is required because the app on your phone is not signed in to Google. The token is what
keeps other people out: without it the script answers `unauthorized` and returns nothing.

## 5. Connect the app

1. Open the app → **Settings → Google Sheets sync**.
2. Paste the **URL** and the **token**.
3. Tap **Test connection**. It should say `Connection OK`.
4. Tap **Save**, then **Sync now**.

Open the Sheet: the `sets` tab now has one row per set. From here on the app syncs by itself
(after each set, when the phone comes back online, and whenever you open the app). The dot on
the Settings tab shows the state: green = synced, amber = sets waiting, blue = syncing,
red = error (details in Settings).

## Reading the Sheet

| Column | Meaning |
| --- | --- |
| `date`, `dayKey` | Training date (YYYY-MM-DD) and day (mon…fri) |
| `exercise`, `setNumber`, `side` | Exercise, set number, `both` / `left` / `right` |
| `weight`, `unit`, `reps`, `rir`, `note` | What you logged |
| `deleted` | `TRUE` when the set was deleted in the app (the row is kept on purpose) |
| `updatedAt`, `createdAt`, `id`, `syncedAt` | Bookkeeping used by sync — leave as is |

Tips:

- Treat the `sets` tab as **read-only**. Edits made directly in the Sheet are not picked up by
  the app and can be overwritten. Change or delete sets in the app instead.
- Sorting, filtering, reordering columns and adding your own columns to the right are fine.
- Do your analysis in **another tab** (pivot tables, charts, `=QUERY(sets!A:O, …)`), and filter
  out rows where `deleted` is `TRUE`.
- Do not rename the `sets` tab or the header cells.

## Updating the script later

If `Code.gs` changes, the URL can stay the same as long as you update the **existing**
deployment:

1. **Extensions → Apps Script**, replace the code with the new `Code.gs`, save.
2. **Deploy → Manage deployments**.
3. Select your deployment → pencil icon (**Edit**).
4. Version: **New version** → **Deploy**.

Do **not** use "New deployment" for updates: that creates a different URL, and you would have to
paste the new one into the app. Saving the code alone is not enough either — the `/exec` URL
keeps running the last deployed version.

## Changing the token

Change the `SYNC_TOKEN` script property (no redeploy needed), then update the token in the app's
Settings. Do this if you think the token leaked.

## Troubleshooting

| Message in the app | What to check |
| --- | --- |
| `Wrong token` | The token in the app differs from `SYNC_TOKEN` (extra space, wrong case). |
| `SYNC_TOKEN script property is not set` | Step 3 was skipped or the property name is misspelled. |
| `Unexpected response…` | The URL must end in `/exec` (not `/dev`), and access must be **Anyone**. |
| `Network error…` | No connection, or a content blocker is blocking `script.google.com`. |
| Sheet does not change after a code update | The new code was saved but not deployed as a new version. |

Nothing is lost while sync is failing: sets stay on the phone and are sent on the next
successful sync.
