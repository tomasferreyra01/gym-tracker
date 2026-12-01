/**
 * Gym Tracker sync endpoint (Google Apps Script web app bound to a Google Sheet).
 *
 * One row per set in the sheet named "sets". Every request is a POST whose body is JSON sent as
 * text/plain, authenticated by a shared secret stored in Script Properties (SYNC_TOKEN). The
 * secret travels only in the body, never in the URL (URLs end up in logs and history).
 *
 *   { token, action: 'ping' }                 -> connection test
 *   { token, action: 'push', ops: [...] }     -> apply changes
 *        op = { op: 'upsert', set } | { op: 'delete', id, updatedAt, set? }
 *   { token, action: 'pull', since?: <iso> }  -> sets written to the sheet after that cursor
 *                                                (every set, soft-deleted ones included, without it)
 *
 * Every answer is JSON with `ok` and the protocol version `v`. GET is not part of the protocol.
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
/** Bumped when the request/response format changes; the app refuses to sync with another version. */
const PROTOCOL_VERSION = 4;
/** A shorter secret is refused outright (generate one with: openssl rand -base64 32). */
const MIN_TOKEN_LENGTH = 24;
/** Request body limit in characters, checked before the body is parsed. */
const MAX_BODY_CHARS = 200000;
const MAX_OPS = 500;
/** Timestamps further in the future than this (device clock far ahead) are refused. */
const MAX_CLOCK_AHEAD_MS = 24 * 60 * 60 * 1000;

/** The weekday of the set's date. */
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
/** The routine a set was logged under (push, pull… or one the user created). */
const ROUTINE_ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const SIDES = ['both', 'left', 'right'];
const UNITS = ['kg', 'lb'];
/** Most drop segments one set may have. */
const MAX_DROPS = 20;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_EXERCISE_CHARS = 100;
const MAX_NOTE_CHARS = 500;

/**
 * Column order for a new sheet. Columns are located by header name, so they can be reordered; a
 * column an existing sheet does not have yet (routineId, added in protocol 3; drop, added in
 * protocol 4) is appended at the right on the next push.
 *
 * `drop` is the position inside a drop set: empty for a normal set and for the first, heaviest
 * segment; 1, 2… for the segments done right after it with less weight. Those rows share the
 * `setNumber` of their first segment and count as one set.
 */
const HEADERS = [
  'date', 'dayKey', 'routineId', 'exercise', 'setNumber', 'drop', 'side', 'weight', 'unit', 'reps', 'rir', 'note',
  'deleted', 'updatedAt', 'createdAt', 'id', 'syncedAt',
];
/** Stored as plain text so Sheets never reinterprets them (dates, ids, notes starting with "="). */
const TEXT_COLUMNS = ['date', 'dayKey', 'routineId', 'exercise', 'side', 'unit', 'note', 'updatedAt', 'createdAt', 'id', 'syncedAt'];

// ---------------------------------------------------------------------------------------------
// Web app entry points
// ---------------------------------------------------------------------------------------------

function doGet() {
  // No data and no secret ever travel through GET.
  return respond(function () {
    throw requestError('This endpoint only accepts POST requests: update the Gym Tracker app');
  });
}

function doPost(e) {
  return respond(function () {
    const request = parseRequest(e && e.postData && e.postData.contents);
    verifyToken(PropertiesService.getScriptProperties().getProperty(TOKEN_PROPERTY), request.token);
    if (request.action === 'ping') return { ok: true };
    // Reads take the same lock as writes: a pull can never observe half of a batch, so the
    // cursor it returns never skips rows that are still being written.
    return withLock(function () {
      if (request.action === 'pull') {
        const table = readTable(false);
        // Rows without a usable syncedAt (pasted or hand-edited) would never match a cursor.
        const stamped = backfillSyncedAt(table.records, nextSyncedAt(table.records, Date.now()));
        if (stamped.length) {
          writeChanges(table, stamped);
          SpreadsheetApp.flush();
        }
        const selected = selectSince(table.records, request.since);
        return { ok: true, sets: selected.sets, cursor: selected.cursor };
      }
      const now = Date.now();
      const table = readTable(true);
      const result = applyOps(table.records, request.ops, nextSyncedAt(table.records, now), now);
      writeChanges(table, result.changedIds);
      SpreadsheetApp.flush();
      return { ok: true, applied: result.applied, skipped: result.skipped, rejected: result.rejected, current: result.current };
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
  return ContentService.createTextOutput(JSON.stringify(answer(work))).setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------------------------------------
// Pure logic (no Google services) - mirrored by unit tests in the app repository
// ---------------------------------------------------------------------------------------------

/** Runs a request handler and turns its result, or whatever it throws, into the response payload. */
function answer(work) {
  let payload;
  try {
    payload = work();
  } catch (err) {
    payload = { ok: false, error: String((err && err.message) || err) };
    // Tells the app that repeating the same request cannot succeed, so it stops retrying.
    if (err && err.permanent === true) payload.permanent = true;
  }
  payload.v = PROTOCOL_VERSION;
  return payload;
}

/** An error the caller has to fix (bad token, malformed or oversized request): retrying is pointless. */
function requestError(message) {
  const err = new Error(message);
  err.permanent = true;
  return err;
}

/**
 * Checks the raw POST body and returns { token, action, ops, since }. The size limit applies
 * before any parsing, so an anonymous caller cannot make the script chew on a huge payload.
 */
function parseRequest(raw) {
  if (typeof raw !== 'string' || raw === '') throw requestError('bad request: empty body');
  if (raw.length > MAX_BODY_CHARS) throw requestError('payload too large');
  let body;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    throw requestError('bad request: body is not JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw requestError('bad request: body is not an object');
  if (body.action !== 'ping' && body.action !== 'push' && body.action !== 'pull') {
    throw requestError('unsupported request: update the Gym Tracker app');
  }
  const request = { token: body.token, action: body.action, ops: [], since: '' };
  if (body.action === 'push') {
    if (!Array.isArray(body.ops)) throw requestError('bad request: ops must be a list');
    if (body.ops.length > MAX_OPS) throw requestError('too many ops in one request');
    request.ops = body.ops;
  }
  if (body.action === 'pull' && body.since !== undefined && body.since !== null && body.since !== '') {
    if (typeof body.since !== 'string' || toIso(Date.parse(body.since)) !== body.since) throw requestError('bad request: since is not a cursor');
    request.since = body.since;
  }
  return request;
}

/** Throws unless `provided` is the configured secret and that secret is long enough to resist guessing. */
function verifyToken(expected, provided) {
  if (!expected) throw requestError('SYNC_TOKEN script property is not set');
  if (String(expected).length < MIN_TOKEN_LENGTH) {
    throw requestError('SYNC_TOKEN must be at least ' + MIN_TOKEN_LENGTH + ' characters: set a longer one in Script Properties');
  }
  if (typeof provided !== 'string' || provided !== expected) throw requestError('unauthorized');
}

function isNumberIn(value, min, max) {
  return typeof value === 'number' && isFinite(value) && value >= min && value <= max;
}

function isTimestamp(value, nowMs) {
  return isNumberIn(value, 0, nowMs + MAX_CLOCK_AHEAD_MS);
}

/**
 * Name of the first field of `set` that is not acceptable, or '' when the set is valid. Numbers
 * must be real numbers (a string could be a formula), enums must match, and text has length caps.
 * The ranges are deliberately wider than what the app lets you enter.
 */
function invalidField(set, nowMs) {
  if (!set || typeof set !== 'object') return 'set';
  if (typeof set.id !== 'string' || !ID_PATTERN.test(set.id)) return 'id';
  if (typeof set.date !== 'string' || !DATE_PATTERN.test(set.date)) return 'date';
  if (DAY_KEYS.indexOf(set.dayKey) < 0) return 'dayKey';
  if (typeof set.routineId !== 'string' || !ROUTINE_ID_PATTERN.test(set.routineId)) return 'routineId';
  if (typeof set.exercise !== 'string' || set.exercise.trim() === '' || set.exercise.length > MAX_EXERCISE_CHARS) return 'exercise';
  if (!isNumberIn(set.setNumber, 0, 10000)) return 'setNumber';
  if (set.drop !== undefined && set.drop !== null && !(isNumberIn(set.drop, 0, MAX_DROPS) && Math.floor(set.drop) === set.drop)) return 'drop';
  if (SIDES.indexOf(set.side) < 0) return 'side';
  if (!isNumberIn(set.weight, 0, 100000)) return 'weight';
  if (UNITS.indexOf(set.unit) < 0) return 'unit';
  if (!isNumberIn(set.reps, 0, 10000)) return 'reps';
  if (set.rir !== undefined && set.rir !== null && !isNumberIn(set.rir, 0, 10)) return 'rir';
  if (set.note !== undefined && set.note !== null && (typeof set.note !== 'string' || set.note.length > MAX_NOTE_CHARS)) return 'note';
  if (set.deleted !== undefined && set.deleted !== null && typeof set.deleted !== 'boolean') return 'deleted';
  if (!isTimestamp(set.createdAt, nowMs)) return 'createdAt';
  if (!isTimestamp(set.updatedAt, nowMs)) return 'updatedAt';
  return '';
}

/** Copy of a validated set holding only the known fields (nothing else ever reaches the sheet). */
function cleanSet(set) {
  const clean = {
    id: set.id,
    date: set.date,
    dayKey: set.dayKey,
    routineId: set.routineId,
    exercise: set.exercise,
    setNumber: set.setNumber,
    side: set.side,
    weight: set.weight,
    unit: set.unit,
    reps: set.reps,
    createdAt: set.createdAt,
    updatedAt: set.updatedAt,
  };
  if (typeof set.drop === 'number' && set.drop > 0) clean.drop = set.drop;
  if (typeof set.rir === 'number') clean.rir = set.rir;
  if (typeof set.note === 'string' && set.note !== '') clean.note = set.note;
  if (set.deleted === true) clean.deleted = true;
  return clean;
}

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

/**
 * Apply sync operations to `records` (map id -> set-like object with `syncedAt`), in place.
 * Last write wins on `updatedAt`; an equal timestamp is a no-op so retries are idempotent.
 * - Every op is validated in full first. An invalid one is left out and listed in `rejected`
 *   ({ id, reason }), so one bad record can never block the rest of the batch or later batches.
 * - A row whose stored `updatedAt` is unreadable counts as older than anything.
 * - When the sheet already holds a newer version, the op is skipped and that version is returned
 *   in `current`, so the device that sent the stale change converges on what the sheet has.
 * - A delete for an id the sheet has never seen is stored as a tombstone row (from `op.set`), so
 *   devices that received the set through another path still learn about the delete.
 */
function applyOps(records, ops, syncedAt, nowMs) {
  const changed = Object.create(null);
  const current = Object.create(null);
  const rejected = [];
  let applied = 0;
  let skipped = 0;
  const reject = function (op, reason) {
    const source = op && (op.op === 'upsert' ? op.set : op);
    const id = source && typeof source.id === 'string' ? source.id.slice(0, 64) : '';
    rejected.push({ id: id, reason: reason });
  };
  ops.forEach(function (op) {
    if (!op || (op.op !== 'upsert' && op.op !== 'delete')) return reject(op, 'op');
    let incoming;
    let tombstone = null;
    if (op.op === 'upsert') {
      const field = invalidField(op.set, nowMs);
      if (field) return reject(op, field);
      incoming = cleanSet(op.set);
    } else {
      if (typeof op.id !== 'string' || !ID_PATTERN.test(op.id)) return reject(op, 'id');
      if (!isTimestamp(op.updatedAt, nowMs)) return reject(op, 'updatedAt');
      incoming = { id: op.id, updatedAt: op.updatedAt };
      if (op.set && op.set.id === op.id && invalidField(op.set, nowMs) === '') tombstone = cleanSet(op.set);
    }
    const stored = records[incoming.id];
    const storedAt = stored && isFinite(stored.updatedAt) ? stored.updatedAt : -Infinity;
    if (stored && !(incoming.updatedAt > storedAt)) {
      if (incoming.updatedAt < storedAt) current[incoming.id] = true;
      skipped += 1;
      return;
    }
    if (op.op === 'delete') {
      const base = stored || tombstone;
      if (!base) {
        skipped += 1; // unknown id and no record to keep as a tombstone: nothing to propagate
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
    rejected: rejected,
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
    // '' for a row written before protocol 3: the app then derives the routine from dayKey.
    routineId: text('routineId'),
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
  // Empty for a main segment and for every row written before protocol 4: left out, which the app
  // reads as 0. Anything that is not a number is passed on as it is, for the app to refuse.
  const drop = cell('drop');
  if (drop !== '' && drop !== null && drop !== undefined && Number(drop) !== 0) record.drop = isNaN(Number(drop)) ? String(drop) : Number(drop);
  const rir = cell('rir');
  if (rir !== '' && rir !== null && rir !== undefined && !isNaN(Number(rir))) record.rir = Number(rir);
  if (text('note') !== '') record.note = text('note');
  const deleted = cell('deleted');
  if (deleted === true || String(deleted).toUpperCase() === 'TRUE') record.deleted = true;
  return record;
}

/**
 * A row as it must be written back to keep the columns this script does not know: where a cell
 * holds a formula, the formula (not the value it currently shows) is what gets rewritten.
 */
function keepFormulas(valuesRow, formulasRow) {
  if (!formulasRow) return valuesRow;
  return valuesRow.map(function (value, i) {
    const formula = formulasRow[i];
    return typeof formula === 'string' && formula !== '' ? formula : value;
  });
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
  put('routineId', record.routineId);
  put('exercise', record.exercise);
  put('setNumber', record.setNumber);
  put('drop', record.drop > 0 ? record.drop : '');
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
  const col = Object.create(null);
  header.forEach(function (name, i) {
    const key = String(name).trim();
    if (key !== '' && col[key] === undefined) col[key] = i;
  });
  return col;
}

function emptyTable() {
  return { sheet: null, col: columnMap(HEADERS), width: HEADERS.length, records: Object.create(null), rowNumbers: Object.create(null), rows: Object.create(null) };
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
  // Rewriting a row writes every cell of it. Columns added by hand next to the data may hold
  // formulas, so those are read too (only when such columns exist, and only before a write).
  const hasOwnColumns = values[0].some(function (name) {
    return HEADERS.indexOf(String(name).trim()) === -1;
  });
  const formulas = create && hasOwnColumns ? sheet.getDataRange().getFormulas() : null;
  const timeZone = spreadsheet.getSpreadsheetTimeZone();
  const formatDate = function (d) {
    return Utilities.formatDate(d, timeZone, 'yyyy-MM-dd');
  };
  // Maps keyed by ids coming from requests and cells have no prototype ("__proto__" is just a key).
  const table = { sheet: sheet, col: col, width: values[0].length, records: Object.create(null), rowNumbers: Object.create(null), rows: Object.create(null) };
  for (let r = 1; r < values.length; r += 1) {
    const record = rowToRecord(values[r], col, formatDate);
    if (record.id === '' || table.records[record.id]) continue; // blank or duplicated row: ignore
    table.records[record.id] = record;
    table.rowNumbers[record.id] = r + 1;
    table.rows[record.id] = keepFormulas(values[r], formulas && formulas[r]);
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
  const existing = Object.create(null);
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
