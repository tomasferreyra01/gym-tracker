import type { RejectedChange } from '../application/ports';
import { dayKeyOf } from '../domain/dates';
import { legacyRoutineId } from '../domain/routines';
import { MAX_DROPS } from '../domain/sets';
import { DAY_KEYS, ROUTINE_ID_PATTERN, type DayKey, type RoutineId, type SetEntry, type Side, type Unit } from '../domain/types';

const SIDES: readonly Side[] = ['both', 'left', 'right'];
const UNITS: readonly Unit[] = ['kg', 'lb'];
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The weekday and routine of a remote record. A row written before protocol 3 has no `routineId`
 * and its `dayKey` names the routine it was logged under (Monday = Push…): it gets that routine,
 * and the weekday is read from its date. Undefined when the row cannot be placed.
 */
function remoteRoutine(r: Record<string, unknown>, date: string): { dayKey: DayKey; routineId: RoutineId } | undefined {
  if (r.routineId === undefined || r.routineId === null || r.routineId === '') {
    const routineId = legacyRoutineId(r.dayKey);
    const dayKey = dayKeyOf(date) as DayKey | undefined;
    return routineId && dayKey ? { dayKey, routineId } : undefined;
  }
  if (typeof r.routineId !== 'string' || !ROUTINE_ID_PATTERN.test(r.routineId)) return undefined;
  return DAY_KEYS.includes(r.dayKey as DayKey) ? { dayKey: r.dayKey as DayKey, routineId: r.routineId } : undefined;
}

/**
 * The drop position of a remote record: 0 when the row has none (every row written before
 * protocol 4, and every main segment). Undefined when the cell holds something else.
 */
function remoteDrop(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return 0;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_DROPS ? raw : undefined;
}

/** Validates a record coming from the remote store; anything malformed (hand-edited Sheet rows) is dropped. */
export function parseRemoteSet(raw: unknown): SetEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return null;
  const placed = remoteRoutine(r, r.date);
  if (!placed) return null;
  if (typeof r.exercise !== 'string' || !r.exercise.trim()) return null;
  if (!SIDES.includes(r.side as Side) || !UNITS.includes(r.unit as Unit)) return null;
  if (!isNum(r.setNumber) || !isNum(r.weight) || !isNum(r.reps) || !isNum(r.createdAt) || !isNum(r.updatedAt)) return null;
  const drop = remoteDrop(r.drop);
  if (drop === undefined) return null;
  return {
    id: r.id,
    date: r.date,
    dayKey: placed.dayKey,
    routineId: placed.routineId,
    exercise: r.exercise,
    setNumber: r.setNumber,
    ...(drop > 0 ? { drop } : {}),
    side: r.side as Side,
    weight: r.weight,
    unit: r.unit as Unit,
    reps: r.reps,
    ...(isNum(r.rir) ? { rir: r.rir } : {}),
    ...(typeof r.note === 'string' && r.note ? { note: r.note } : {}),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ...(r.deleted === true ? { deleted: true } : {}),
  };
}

export function parseSets(raw: unknown): { sets: SetEntry[]; dropped: number } {
  const rows = Array.isArray(raw) ? raw : [];
  const sets = rows.map(parseRemoteSet).filter((s): s is SetEntry => s !== null);
  return { sets, dropped: rows.length - sets.length };
}

export function parseRejected(raw: unknown): RejectedChange[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is { id: string; reason?: unknown } => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string')
    .map((r) => ({ id: r.id, reason: typeof r.reason === 'string' ? r.reason : 'invalid' }));
}
