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
the token can read and write your gym data, so it must be long and random. Generate one in a
terminal:

```sh
openssl rand -base64 32
```

(or take 32+ random characters from a password manager). The script **refuses tokens shorter
than 24 characters**: the app then shows `SYNC_TOKEN must be at least 24 characters`. Avoid
spaces, and do not reuse a password.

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

How the token is protected:

- It is sent only inside the body of HTTPS POST requests, never in the URL, so it does not end
  up in browser history, server logs or referrers. Opening the URL in a browser (a GET) only
  says that the endpoint accepts POST.
- The app only sends it to `https://script.google.com/…`; any other address is refused when you
  save it.
- It is stored on your phone, in the app's local storage. Anyone with the unlocked phone could
  read it; change it (see below) if the phone is lost.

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
| `date`, `dayKey` | Training date (YYYY-MM-DD) and its weekday (mon…sun) |
| `routineId` | The routine the set belongs to (`push`, `pull`, `squat`, `upper`, `hamstring`, or one you created) |
| `exercise`, `setNumber`, `side` | Exercise, set number, `both` / `left` / `right` |
| `drop` | Empty for a normal set. In a drop set (weight lowered without resting), the first, heaviest part is empty and the parts after it are `1`, `2`…; all of them share one `setNumber` and are one set |
| `weight`, `unit`, `reps`, `rir`, `note` | What you logged |
| `deleted` | `TRUE` when the set was deleted in the app (the row is kept on purpose) |
| `updatedAt`, `createdAt`, `id`, `syncedAt` | Bookkeeping used by sync — leave as is |

Tips:

- Treat the `sets` tab as **read-only**. Edits made directly in the Sheet are not picked up by
  the app and can be overwritten. Change or delete sets in the app instead.
- Sorting, filtering, reordering columns and adding your own columns to the right are fine (formulas in them are kept when the app updates a row).
- Do your analysis in **another tab** (pivot tables, charts, `=QUERY(sets!A:Q, …)`), and filter
  out rows where `deleted` is `TRUE`.
- To count sets, or to look for your heaviest one, use only the rows where `drop` is empty. To
  add up volume (weight × reps), use all of them.
- Do not rename the `sets` tab or the header cells.

## Updating the script later

The app and the script have to speak the same protocol version. After an app update that changes
`Code.gs`, the app stops syncing and shows `The Apps Script is out of date` until you redeploy
(nothing is lost meanwhile: sets wait on the phone). Update the **existing** deployment so the
URL stays the same:

1. **Extensions → Apps Script**, replace the code with the new `Code.gs`, save.
2. **Deploy → Manage deployments**.
3. Select your deployment → pencil icon (**Edit**).
4. Version: **New version** → **Deploy**.
5. In the app: **Settings → Sync now**.

Do **not** use "New deployment" for updates: that creates a different URL, and you would have to
paste the new one into the app. Saving the code alone is not enough either — the `/exec` URL
keeps running the last deployed version.

### Upgrading to protocol 4 (drop sets)

The app can log drop sets: a set whose weight is lowered once or more without resting. Each part
is a row of its own, and the new `drop` column says which part it is. The script has to be
updated once, as described above (paste the new `Code.gs`, **Manage deployments → Edit → New
version → Deploy**, then **Settings → Sync now** in the app). What happens then:

- The first push adds a `drop` column at the right end of the `sets` tab (new sheets get it next
  to `setNumber`). You can drag it wherever you like: columns are found by their header.
- Nothing is sent again and no existing row changes. Rows written before the update keep an
  empty `drop`, which means "a normal set", exactly what they are.
- A set with two drops is three rows with the same `setNumber`: `drop` empty, `1` and `2`. If
  you count rows to count sets, count only the ones with an empty `drop`.
- The script accepts whole numbers from 0 to 20 in `drop` and refuses anything else (the app
  lists such a set under "Not accepted").

Until the script is updated the app shows `The Apps Script is out of date` and keeps the sets on
the phone; nothing is lost. If you skipped the protocol 3 update, this one covers it: read the
next section too.

### Upgrading to protocol version 3 (routines)

The app no longer treats the weekday as the routine: every set now carries a `routineId`, and
`dayKey` is just the weekday of its date. The script has to be updated once, as described above
(paste the new `Code.gs`, **Manage deployments → Edit → New version → Deploy**, then
**Settings → Sync now** in the app). What happens then:

- The first push adds a `routineId` column at the right end of the `sets` tab (new sheets get it
  next to `dayKey`). You can drag it wherever you like: columns are found by their header.
- The app sends every set again, once, to fill that column. Rows written before the change get
  the routine their day meant back then: `mon` → `push`, `tue` → `pull`, `wed` → `squat`,
  `thu` → `upper`, `fri` → `hamstring`. With many sets this takes a few sync rounds.
- `dayKey` is corrected to the real weekday of `date` (it used to hold the routine's day, so a
  Saturday session read `mon`). Saturdays and Sundays are now valid values.
- Your weekly schedule (which routine on which day) is a setting of the app on each device; it
  is not stored in the Sheet.

If you built formulas on `dayKey` to tell routines apart, point them at `routineId` instead.
Until the script is updated the app shows `The Apps Script is out of date` and keeps the sets
on the phone; nothing is lost.

### Upgrading from the first version of the script

Protocol version 2 and later differ from the first script in ways you will notice:

- Everything goes through POST. The first script served pulls with GET and the token in the
  URL; the current app no longer does that, so the old script must be replaced as described
  above.
- Tokens shorter than 24 characters are refused. If yours is shorter, generate a new one
  (`openssl rand -base64 32`), put it in the `SYNC_TOKEN` script property and in the app.
- Because the old token travelled in URLs, replacing it is a good idea even if it is long enough.

## Changing the token

Change the `SYNC_TOKEN` script property (no redeploy needed), then update the token in the app's
Settings. Do this if you think the token leaked.

## Troubleshooting

| Message in the app | What to check |
| --- | --- |
| `Wrong token` | The token in the app differs from `SYNC_TOKEN` (extra space, wrong case). |
| `SYNC_TOKEN script property is not set` | Step 3 was skipped or the property name is misspelled. |
| `SYNC_TOKEN must be at least 24 characters` | Set a longer token in Script Properties and in the app (step 3). |
| `The Apps Script is out of date` | Paste the current `Code.gs` and deploy it as a **New version** of the same deployment. |
| `The Apps Script URL must be on https://script.google.com/` | Paste the Web app URL from step 4, nothing else. |
| Status `Stopped` | The error cannot fix itself (token, URL, outdated script), so the app stopped retrying. Fix it, then **Save** or **Sync now**. |
| `Not accepted: N sets…` | The Sheet refused those sets as invalid (the field is named). They stay on the phone; edit them in the app to send them again. |
| `Ignored rows: N…` | Rows in the Sheet are not valid sets, usually after editing the `sets` tab by hand. Fix or delete those rows. |
| `Unexpected response…` | The URL must end in `/exec` (not `/dev`), and access must be **Anyone**. |
| `Network error…` | No connection, or a content blocker is blocking `script.google.com`. |
| Sheet does not change after a code update | The new code was saved but not deployed as a new version. |

Nothing is lost while sync is failing: sets stay on the phone and are sent on the next
successful sync.
