// Checks out/import.json against the real server code before anything is sent.
//
//   node tools/import/validate.mjs [path/to/import.json]
//
// apps-script/Code.gs is evaluated as it is (the same way appsScriptCode.test.ts does) and its own
// validation runs over every record, so "valid here" means "accepted by the deployed script".
// Only counts and record ids are printed, never the data.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const file = process.argv[2] ?? join(here, 'out', 'import.json');
const source = readFileSync(join(here, '..', '..', 'apps-script', 'Code.gs'), 'utf8');
const gs = new Function(`${source}\nreturn { PROTOCOL_VERSION, MAX_OPS, MAX_BODY_CHARS, invalidField, parseRequest, applyOps };`)();

const EXPECTED_PROTOCOL = 4;
const FIRST_DATE = '2026-05-18';
const LAST_DATE = '2026-12-01';
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const FIELDS = ['id', 'date', 'dayKey', 'routineId', 'exercise', 'setNumber', 'side', 'weight', 'unit', 'reps', 'rir', 'note', 'createdAt', 'updatedAt', 'deleted'];
const ROUTINES = ['push', 'pull', 'squat', 'upper', 'hamstring'];
/** Same batch limits as push.py. */
const BATCH_OPS = 200;

const records = JSON.parse(readFileSync(file, 'utf8'));
const now = Date.now();
const problems = [];
const fail = (record, what) => problems.push(`${record && record.id}: ${what}`);

if (gs.PROTOCOL_VERSION !== EXPECTED_PROTOCOL) problems.push(`Code.gs speaks protocol ${gs.PROTOCOL_VERSION}, the importer was written for ${EXPECTED_PROTOCOL}`);
if (!Array.isArray(records) || records.length === 0) problems.push('import.json holds no records');

const ids = new Set();
const groups = new Map();
const sessions = new Map();
for (const r of Array.isArray(records) ? records : []) {
  const field = gs.invalidField(r, now);
  if (field) fail(r, `rejected by Code.gs (${field})`);
  if (ids.has(r.id)) fail(r, 'duplicated id');
  ids.add(r.id);
  const unknown = Object.keys(r).filter((k) => !FIELDS.includes(k));
  if (unknown.length) fail(r, `unknown fields: ${unknown.join(', ')}`);
  if (!(r.date >= FIRST_DATE && r.date <= LAST_DATE)) fail(r, 'date out of range');
  if (Number.isNaN(Date.parse(`${r.date}T00:00:00Z`))) fail(r, 'date is not a calendar date');
  else if (DAY_KEYS[new Date(`${r.date}T00:00:00Z`).getUTCDay()] !== r.dayKey) fail(r, 'dayKey is not the weekday of date');
  if (!ROUTINES.includes(r.routineId)) fail(r, 'unknown routine');
  if (r.unit !== 'kg' && r.unit !== 'lb') fail(r, 'unit');
  if (r.side !== 'both') fail(r, 'side');
  if (!Number.isInteger(r.reps) || r.reps < 1 || r.reps > 100) fail(r, 'reps must be a whole number from 1 to 100');
  if (!(r.weight > 0 && r.weight <= 1000)) fail(r, 'weight must be above 0');
  if (!Number.isInteger(r.setNumber) || r.setNumber < 1) fail(r, 'setNumber');
  if (r.deleted !== false) fail(r, 'deleted must be false');
  if (!(r.updatedAt <= now)) fail(r, 'updatedAt is in the future');
  if (new Date(r.createdAt - 3 * 3600 * 1000).toISOString().slice(0, 10) !== r.date) fail(r, 'createdAt is not on the day of date (UTC-3)');
  const group = `${r.date}|${r.routineId}|${r.exercise}`;
  groups.set(group, [...(groups.get(group) ?? []), r.setNumber]);
  const session = `${r.date}|${r.routineId}`;
  sessions.set(session, [...(sessions.get(session) ?? []), r.createdAt]);
}
for (const [group, numbers] of groups) {
  if (numbers.some((n, i) => n !== i + 1)) problems.push(`${group.split('|').slice(0, 2).join(' ')}: set numbers are not 1..n in order`);
}
for (const [session, stamps] of sessions) {
  if (Math.max(...stamps) - Math.min(...stamps) >= 60_000) problems.push(`${session}: spans a minute or more`);
  if (new Set(stamps).size !== stamps.length) problems.push(`${session}: repeated createdAt`);
}

// The whole request path, in the batches push.py sends: body limits, then apply twice (idempotent).
let applied = 0;
let skippedOnRetry = 0;
let batches = 0;
if (problems.length === 0) {
  const sheet = {};
  for (let i = 0; i < records.length; i += BATCH_OPS) {
    const ops = records.slice(i, i + BATCH_OPS).map((set) => ({ op: 'upsert', set }));
    const body = JSON.stringify({ token: 'x'.repeat(64), action: 'push', ops });
    batches += 1;
    try {
      const request = gs.parseRequest(body);
      const first = gs.applyOps(sheet, request.ops, new Date(now).toISOString(), now);
      const again = gs.applyOps(sheet, request.ops, new Date(now + 1).toISOString(), now);
      if (first.rejected.length || first.skipped || again.applied || again.rejected.length) problems.push(`batch ${batches}: not applied cleanly`);
      applied += first.applied;
      skippedOnRetry += again.skipped;
    } catch (err) {
      problems.push(`batch ${batches}: ${err.message}`);
    }
  }
  if (applied !== records.length || skippedOnRetry !== records.length) problems.push('a second push is not a no-op');
}

if (problems.length) {
  console.error(`INVALID: ${problems.length} problem(s)`);
  for (const p of problems.slice(0, 50)) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`OK: ${records.length} records valid against Code.gs (protocol ${gs.PROTOCOL_VERSION}), ${ids.size} unique ids`);
console.log(`OK: ${batches} batches applied ${applied}, pushed again skipped ${skippedOnRetry} (idempotent)`);
