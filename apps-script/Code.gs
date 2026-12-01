/**
 * Gym Tracker sync endpoint (Google Apps Script web app bound to a Google Sheet).
 *
 * One row per set in the sheet named "sets". The app pushes changes with POST and reads them
 * back with GET. Both are protected by a shared secret stored in Script Properties (SYNC_TOKEN).
 *
 *   POST body (JSON sent as text/plain):
 *     { token, ops: [ { op: 'upsert', set } | { op: 'delete', id, updatedAt } ] }
 *   GET ?token=...                -> every set (including soft-deleted ones)
 *   GET ?token=...&since=<iso>    -> sets written to the sheet after that cursor
 *   GET ?token=...&ping=1         -> connection test
 *
 * Conflicts: last write wins on `updatedAt` (the time the set was edited in the app).
 * Deletes are soft: the row stays with deleted = TRUE so other devices learn about it.
 * `syncedAt` is the server time of the last write to a row; it is the pull cursor, so a device
 * with a wrong clock can never hide its changes from the others.
 *
 * Setup instructions: see README.md next to this file.
 */

const SHEET_NAME = 'sets';
const TOKEN_PROPERTY = 'SYNC_TOKEN';

/** Column order for a new sheet. Columns are located by header name, so they can be reordered. */
const HEADERS = [
  'date', 'dayKey', 'exercise', 'setNumber', 'side', 'weight', 'unit', 'reps', 'rir', 'note',
  'deleted', 'updatedAt', 'createdAt', 'id', 'syncedAt',
];
/** Stored as plain text so Sheets never reinterprets them (dates, ids, notes starting with "="). */
const TEXT_COLUMNS = ['date', 'dayKey', 'exercise', 'side', 'unit', 'note', 'updatedAt', 'createdAt', 'id', 'syncedAt'];

// ---------------------------------------------------------------------------------------------
// Web app entry points
// ---------------------------------------------------------------------------------------------

function doGet(e) {
  return respond(function () {
    const params = (e && e.parameter) || {};
    checkToken(params.token);
    if (params.ping) return { ok: true, rows: Object.keys(readTable(false).records).length };
    // Reads take the same lock as writes: a pull can never observe half of a batch, so the
    // cursor it returns never skips rows that are still being written.
    return withLock(function () {
      const table = readTable(false);
      // Rows without a usable syncedAt (pasted or hand-edited) would never match a cursor.
      const stamped = backfillSyncedAt(table.records, nextSyncedAt(table.records, Date.now()));
      if (stamped.length) {
        writeChanges(table, stamped);
        SpreadsheetApp.flush();
      }
      const selected = selectSince(table.records, params.since);
      return { ok: true, sets: selected.sets, cursor: selected.cursor };
    });
  });
}

function doPost(e) {
  return respond(function () {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken(body.token);
    const ops = Array.isArray(body.ops) ? body.ops : [];
    return withLock(function () {
      const table = readTable(true);
      const result = applyOps(table.records, ops, nextSyncedAt(table.records, Date.now()));
      writeChanges(table, result.changedIds);
      SpreadsheetApp.flush();
      return { ok: true, applied: result.applied, skipped: result.skipped, current: result.current };
    });
  });
}

function withLock(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}

function respond(work) {
  let payload;
  try {
    payload = work();
  } catch (err) {
    payload = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken(token) {
  const expected = PropertiesService.getScriptProperties().getProperty(TOKEN_PROPERTY);
  if (!expected) throw new Error('SYNC_TOKEN script property is not set');
  if (typeof token !== 'string' || token !== expected) throw new Error('unauthorized');
}

// ---------------------------------------------------------------------------------------------
// Pure logic (no Google services) - mirrored by unit tests in the app repository
// ---------------------------------------------------------------------------------------------

/** Epoch milliseconds from a cell that may hold an ISO string, a number or a Date. */
function toMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value !== '') {
    const asNumber = Number(value);
    if (!isNaN(asNumber)) return asNumber;
    const parsed = Date.parse(value);
    if (!isNaN(parsed)) return parsed;
  }
  return NaN;
}

/** ISO string for epoch milliseconds; '' for anything a Date cannot represent (never throws). */
function toIso(ms) {
  return typeof ms === 'number' && isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : '';
}

/**
 * Server stamp for a batch: strictly after every stamp already in the sheet, even when two
 * requests land in the same millisecond or the server clock steps back. Pull cursors compare
 * with a strict ">", so a row must never receive a stamp at or below a cursor already handed out.
 */
function nextSyncedAt(records, nowMs) {
  let latest = -Infinity;
  Object.keys(records).forEach(function (id) {
    const ms = Date.parse(records[id].syncedAt);
    if (ms > latest) latest = ms;
  });
  return toIso(Math.max(nowMs, latest + 1));
}

/** Stamps rows whose syncedAt is missing or unreadable so cursor-based pulls return them. */
function backfillSyncedAt(records, syncedAt) {
  const stamped = [];
  Object.keys(records).forEach(function (id) {
    const stored = records[id].syncedAt;
    if (stored && toIso(Date.parse(stored)) === stored) return;
    records[id] = Object.assign({}, records[id], { syncedAt: syncedAt });
    stamped.push(id);
  });
  return stamped;
}

function withoutSyncedAt(record) {
  const set = Object.assign({}, record);
  delete set.syncedAt;
  return set;
}

function isValidSet(set) {
  return !!set && typeof set.id === 'string' && set.id !== '' && typeof set.updatedAt === 'number' && !isNaN(set.updatedAt);
}

/**
 * Apply sync operations to `records` (map id -> set-like object with `syncedAt`), in place.
 * Last write wins on `updatedAt`; an equal timestamp is a no-op so retries are idempotent.
 * - A row whose stored `updatedAt` is unreadable counts as older than anything.
 * - When the sheet already holds a newer version, the op is skipped and that version is returned
 *   in `current`, so the device that sent the stale change converges on what the sheet has.
 * - A delete for an id the sheet has never seen is stored as a tombstone row (from `op.set`), so
 *   devices that received the set through another path still learn about the delete.
 */
function applyOps(records, ops, syncedAt) {
  const changed = {};
  const current = {};
  let applied = 0;
  let skipped = 0;
  ops.forEach(function (op) {
    const incoming = op && op.op === 'upsert' ? op.set : op;
    if (!op || (op.op !== 'upsert' && op.op !== 'delete') || !isValidSet(incoming)) {
      skipped += 1;
      return;
    }
    const stored = records[incoming.id];
    const storedAt = stored && isFinite(stored.updatedAt) ? stored.updatedAt : -Infinity;
    if (stored && !(incoming.updatedAt > storedAt)) {
      if (incoming.updatedAt < storedAt) current[incoming.id] = true;
      skipped += 1;
      return;
    }
    if (op.op === 'delete') {
      const base = stored || (isValidSet(op.set) && op.set.id === incoming.id ? op.set : null);
      if (!base) {
        skipped += 1;
        return;
      }
      records[incoming.id] = Object.assign({}, base, { deleted: true, updatedAt: incoming.updatedAt, syncedAt: syncedAt });
    } else {
      records[incoming.id] = Object.assign({}, incoming, { deleted: incoming.deleted === true, syncedAt: syncedAt });
    }
    changed[incoming.id] = true;
    delete current[incoming.id];
    applied += 1;
  });
  return {
    changedIds: Object.keys(changed),
    applied: applied,
    skipped: skipped,
    current: Object.keys(current).map(function (id) {
      return withoutSyncedAt(records[id]);
    }),
  };
}

/** Sets written after `since` (all when empty) plus the cursor to send on the next pull. */
function selectSince(records, since) {
  let cursor = since || '';
  const sets = [];
  Object.keys(records).forEach(function (id) {
    const record = records[id];
    const syncedAt = record.syncedAt || '';
    if (syncedAt > cursor) cursor = syncedAt;
    if (since && !(syncedAt > since)) return;
    sets.push(withoutSyncedAt(record));
  });
  return { sets: sets, cursor: cursor || null };
}

/** Sheet row (array) -> record. `col` maps header name -> column index. */
function rowToRecord(row, col, formatDate) {
  const cell = function (name) {
    return col[name] === undefined ? '' : row[col[name]];
  };
  const text = function (name) {
    const v = cell(name);
    return v === null || v === undefined ? '' : String(v);
  };
  const dateCell = cell('date');
  const record = {
    id: text('id'),
    date: dateCell instanceof Date ? (formatDate ? formatDate(dateCell) : dateCell.toISOString().slice(0, 10)) : text('date'),
    dayKey: text('dayKey'),
    exercise: text('exercise'),
    setNumber: Number(cell('setNumber')),
    side: text('side'),
    weight: Number(cell('weight')),
    unit: text('unit'),
    reps: Number(cell('reps')),
    createdAt: toMillis(cell('createdAt')),
    updatedAt: toMillis(cell('updatedAt')),
    syncedAt: cell('syncedAt') instanceof Date ? cell('syncedAt').toISOString() : text('syncedAt'),
  };
  const rir = cell('rir');
  if (rir !== '' && rir !== null && rir !== undefined && !isNaN(Number(rir))) record.rir = Number(rir);
  if (text('note') !== '') record.note = text('note');
  const deleted = cell('deleted');
  if (deleted === true || String(deleted).toUpperCase() === 'TRUE') record.deleted = true;
  return record;
}

/** Record -> sheet row. Starts from `baseRow` so columns this script does not know are preserved. */
function recordToRow(record, col, width, baseRow) {
  const row = [];
  for (let i = 0; i < width; i += 1) row.push(baseRow && baseRow[i] !== undefined ? baseRow[i] : '');
  const put = function (name, value) {
    if (col[name] !== undefined) row[col[name]] = value === undefined || value === null ? '' : value;
  };
  put('date', record.date);
  put('dayKey', record.dayKey);
  put('exercise', record.exercise);
  put('setNumber', record.setNumber);
  put('side', record.side);
  put('weight', record.weight);
  put('unit', record.unit);
  put('reps', record.reps);
  put('rir', record.rir);
  put('note', record.note);
  put('deleted', record.deleted === true ? true : '');
  put('updatedAt', toIso(record.updatedAt));
  put('createdAt', toIso(record.createdAt));
  put('id', record.id);
  put('syncedAt', record.syncedAt);
  return row;
}

// ---------------------------------------------------------------------------------------------
// Sheet access
// ---------------------------------------------------------------------------------------------

function columnMap(header) {
  const col = {};
  header.forEach(function (name, i) {
    const key = String(name).trim();
    if (key !== '' && col[key] === undefined) col[key] = i;
  });
  return col;
}

function emptyTable() {
  return { sheet: null, col: columnMap(HEADERS), width: HEADERS.length, records: {}, rowNumbers: {}, rows: {} };
}

/** Reads the whole sheet. With `create`, makes the sheet / missing header columns first. */
function readTable(create) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) {
    if (!create) return emptyTable();
    sheet = spreadsheet.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    if (!create) return emptyTable();
    sheet.getRange(1, 1, 1, HEADERS.length).setNumberFormat('@').setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  let values = sheet.getDataRange().getValues();
  let col = columnMap(values[0]);
  const missing = HEADERS.filter(function (name) {
    return col[name] === undefined;
  });
  if (missing.length && create) {
    sheet.getRange(1, values[0].length + 1, 1, missing.length).setNumberFormat('@').setValues([missing]).setFontWeight('bold');
    values = sheet.getDataRange().getValues();
    col = columnMap(values[0]);
  }
  const timeZone = spreadsheet.getSpreadsheetTimeZone();
  const formatDate = function (d) {
    return Utilities.formatDate(d, timeZone, 'yyyy-MM-dd');
  };
  const table = { sheet: sheet, col: col, width: values[0].length, records: {}, rowNumbers: {}, rows: {} };
  for (let r = 1; r < values.length; r += 1) {
    const record = rowToRecord(values[r], col, formatDate);
    if (record.id === '' || table.records[record.id]) continue; // blank or duplicated row: ignore
    table.records[record.id] = record;
    table.rowNumbers[record.id] = r + 1;
    table.rows[record.id] = values[r];
  }
  return table;
}

/**
 * Rewrites changed rows in place (one write per run of adjacent rows) and appends new ones in a
 * single block. Callers hold the script lock, so readers never see a partially written batch.
 */
function writeChanges(table, changedIds) {
  const sheet = table.sheet;
  const fresh = [];
  const existing = {};
  changedIds.forEach(function (id) {
    const rowNumber = table.rowNumbers[id];
    if (rowNumber) existing[rowNumber] = recordToRow(table.records[id], table.col, table.width, table.rows[id]);
    else fresh.push(recordToRow(table.records[id], table.col, table.width, null));
  });
  const start = sheet.getLastRow() + 1;
  const shortBy = start + fresh.length - 1 - sheet.getMaxRows();
  if (shortBy > 0) sheet.insertRowsAfter(sheet.getMaxRows(), shortBy);
  formatTextColumns(sheet, table);
  contiguousRuns(Object.keys(existing).map(Number)).forEach(function (run) {
    const rows = [];
    for (let i = 0; i < run.count; i += 1) rows.push(existing[run.start + i]);
    sheet.getRange(run.start, 1, rows.length, table.width).setValues(rows);
  });
  if (fresh.length) sheet.getRange(start, 1, fresh.length, table.width).setValues(fresh);
}

/** Row numbers -> ascending runs of adjacent rows: [3, 4, 9] -> [{start: 3, count: 2}, {start: 9, count: 1}]. */
function contiguousRuns(rowNumbers) {
  const runs = [];
  rowNumbers
    .slice()
    .sort(function (a, b) {
      return a - b;
    })
    .forEach(function (n) {
      const last = runs[runs.length - 1];
      if (last && n === last.start + last.count) last.count += 1;
      else runs.push({ start: n, count: 1 });
    });
  return runs;
}

/**
 * Formats the text columns as plain text for every data row, before values are written, so
 * neither appended nor rewritten cells are reinterpreted (dates, ids, notes starting with "=").
 */
function formatTextColumns(sheet, table) {
  const dataRows = sheet.getMaxRows() - 1;
  if (dataRows < 1) return;
  TEXT_COLUMNS.forEach(function (name) {
    if (table.col[name] !== undefined) sheet.getRange(2, table.col[name] + 1, dataRows, 1).setNumberFormat('@');
  });
}
