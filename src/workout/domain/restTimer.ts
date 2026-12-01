/** Rest timer math. The timer is a timestamp, never a counter: it survives backgrounding and reloads. */

export const REST_PRESETS = [60, 90, 120, 180] as const;
export const DEFAULT_REST_SECONDS = 90;

/** A rest that old is not a rest any more (the session ended): the timer stops showing. */
export const REST_STALE_MS = 30 * 60 * 1000;

/** A stored target is only trusted when it is one of the presets. */
export function normalizeRestTarget(value: unknown): number {
  return REST_PRESETS.includes(value as (typeof REST_PRESETS)[number]) ? (value as number) : DEFAULT_REST_SECONDS;
}

export interface RestState {
  elapsedMs: number;
  /** 0..1 of the way to the target */
  progress: number;
  reached: boolean;
  /** started so long ago that it should no longer be shown */
  stale: boolean;
}

/** Where a rest that started at `startedAt` stands at `now`. A clock that went backwards reads as 0. */
export function restState(startedAt: number, targetSeconds: number, now: number): RestState {
  const elapsedMs = Math.max(0, now - startedAt);
  const targetMs = Math.max(1, targetSeconds * 1000);
  return { elapsedMs, progress: Math.min(1, elapsedMs / targetMs), reached: elapsedMs >= targetMs, stale: elapsedMs >= REST_STALE_MS };
}

/** mm:ss, or h:mm:ss from one hour on. */
export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
