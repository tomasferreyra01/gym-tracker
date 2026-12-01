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
    const table = readTable(false);
    if (params.ping) return { ok: true, rows: Object.keys(table.records).length };
    const selected = selectSince(table.records, params.since);
    return { ok: true, sets: selected.sets, cursor: selected.cursor };
  });
}

function doPost(e) {
  return respond(function () {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken(body.token);
    const ops = Array.isArray(body.ops) ? body.ops : [];
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      const table = readTable(true);
      const result = applyOps(table.records, ops, new Date().toISOString());
      writeChanges(table, result.changedIds);
      SpreadsheetApp.flush();
      return { ok: true, applied: result.applied, skipped: result.skipped };
    } finally {
      lock.releaseLock();
    }
  });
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

function toIso(ms) {
  return isNaN(ms) ? '' : new Date(ms).toISOString();
}

function isValidSet(set) {
  return !!set && typeof set.id === 'string' && set.id !== '' && typeof set.updatedAt === 'number' && !isNaN(set.updatedAt);
}

/**
 * Apply sync operations to `records` (map id -> set-like object with `syncedAt`), in place.
 * Last write wins on `updatedAt`; an equal timestamp is a no-op so retries are idempotent.
 * A delete for an id the sheet has never seen is skipped (nothing to propagate).
 */
function applyOps(records, ops, syncedAt) {
  const changed = {};
  let applied = 0;
  let skipped = 0;
  ops.forEach(function (op) {
    const incoming = op && op.op === 'upsert' ? op.set : op;
    if (!op || (op.op !== 'upsert' && op.op !== 'delete') || !isValidSet(incoming)) {
      skipped += 1;
      return;
    }
    const current = records[incoming.id];
    if (current && !(incoming.updatedAt > current.updatedAt)) {
      skipped += 1;
      return;
    }
    if (op.op === 'delete') {
      if (!current) {
        skipped += 1;
        return;
      }
      records[incoming.id] = Object.assign({}, current, { deleted: true, updatedAt: incoming.updatedAt, syncedAt: syncedAt });
    } else {
      records[incoming.id] = Object.assign({}, incoming, { deleted: incoming.deleted === true, syncedAt: syncedAt });
    }
    changed[incoming.id] = true;
    applied += 1;
  });
  return { changedIds: Object.keys(changed), applied: applied, skipped: skipped };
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
    const set = Object.assign({}, record);
    delete set.syncedAt;
    sets.push(set);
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

/** Rewrites changed rows in place and appends new ones in a single block. */
function writeChanges(table, changedIds) {
  const sheet = table.sheet;
  const fresh = [];
  changedIds.forEach(function (id) {
    const rowNumber = table.rowNumbers[id];
    if (rowNumber) {
      const row = recordToRow(table.records[id], table.col, table.width, table.rows[id]);
      sheet.getRange(rowNumber, 1, 1, table.width).setValues([row]);
    } else {
      fresh.push(recordToRow(table.records[id], table.col, table.width, null));
    }
  });
  if (!fresh.length) return;
  const start = sheet.getLastRow() + 1;
  const shortBy = start + fresh.length - 1 - sheet.getMaxRows();
  if (shortBy > 0) sheet.insertRowsAfter(sheet.getMaxRows(), shortBy);
  const formatRow = [];
  for (let i = 0; i < table.width; i += 1) formatRow.push('General');
  TEXT_COLUMNS.forEach(function (name) {
    if (table.col[name] !== undefined) formatRow[table.col[name]] = '@';
  });
  const range = sheet.getRange(start, 1, fresh.length, table.width);
  range.setNumberFormats(fresh.map(function () {
    return formatRow;
  }));
  range.setValues(fresh);
}
