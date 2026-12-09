/** One workout recorded by the owner's watch, reduced to what the app shows. */
export interface WatchActivity {
  id: string;
  name: string;
  /** local start, "YYYY-MM-DD HH:mm:ss" (as Garmin reports it) */
  start: string;
  durationSec: number;
  calories?: number;
  avgHr?: number;
  maxHr?: number;
}

/** The whitelisted entry the `garmin` Edge Function returns (any field may be missing or null). */
export interface GarminEntry {
  activityId?: unknown;
  activityName?: unknown;
  typeKey?: unknown;
  startTimeLocal?: unknown;
  duration?: unknown;
  calories?: unknown;
  averageHR?: unknown;
  maxHR?: unknown;
}

export const STRENGTH_TYPE = 'strength_training';

const LOCAL_START = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** A mapped entry with its Garmin activity type, which only the selector needs. */
export interface TypedActivity extends WatchActivity {
  typeKey?: string;
}

/** Maps one payload entry; undefined when it has no id, no usable start or no duration. */
export function toWatchActivity(raw: unknown): TypedActivity | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const e = raw as GarminEntry;
  const id = typeof e.activityId === 'number' && Number.isFinite(e.activityId) ? String(e.activityId) : typeof e.activityId === 'string' && e.activityId ? e.activityId : undefined;
  const start = typeof e.startTimeLocal === 'string' && LOCAL_START.test(e.startTimeLocal) ? e.startTimeLocal : undefined;
  const durationSec = finite(e.duration);
  if (!id || !start || durationSec === undefined || durationSec < 0) return undefined;
  return {
    id,
    name: typeof e.activityName === 'string' && e.activityName.trim() ? e.activityName.trim() : 'Fuerza',
    start,
    durationSec,
    calories: finite(e.calories),
    avgHr: finite(e.averageHR),
    maxHr: finite(e.maxHR),
    typeKey: typeof e.typeKey === 'string' ? e.typeKey : undefined,
  };
}

/**
 * The strength activities that started on each local day of [from, to] ("YYYY-MM-DD"), earliest
 * first. Days without any are absent; entries outside the range (the request is widened) are dropped.
 */
export function strengthByDay(entries: unknown[], from: string, to: string): Record<string, WatchActivity[]> {
  const byDay: Record<string, WatchActivity[]> = {};
  const strength = entries.map(toWatchActivity).filter((a): a is TypedActivity => a !== undefined && a.typeKey === STRENGTH_TYPE);
  for (const { typeKey: _type, ...activity } of strength) {
    const day = activity.start.slice(0, 10);
    if (day < from || day > to) continue;
    (byDay[day] ??= []).push(activity);
  }
  for (const list of Object.values(byDay)) list.sort((a, b) => a.start.localeCompare(b.start));
  return byDay;
}
