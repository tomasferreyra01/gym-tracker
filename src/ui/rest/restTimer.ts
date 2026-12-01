import { useSyncExternalStore } from 'react';
import { DEFAULT_REST_SECONDS, normalizeRestTarget } from '../../workout/domain/restTimer';

/**
 * Rest timer state: when the current rest started and the target to rest for. Both live in
 * localStorage on this device only (never synced), so a rest survives a tab switch, the app going
 * to the background and a reload. Storage failures (private mode) only cost that persistence.
 */
export interface RestTimer {
  /** when the last set was logged; null while no rest is shown */
  startedAt: number | null;
  targetSeconds: number;
}

const KEY_TARGET = 'gym-tracker.rest.target';
const KEY_STARTED = 'gym-tracker.rest.startedAt';

function read(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function write(key: string, value: number | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(value));
  } catch {
    // not persisted: the timer still works until the page is closed
  }
}

let state: RestTimer | undefined;
const listeners = new Set<() => void>();

const get = (): RestTimer => (state ??= { startedAt: read(KEY_STARTED), targetSeconds: normalizeRestTarget(read(KEY_TARGET) ?? DEFAULT_REST_SECONDS) });

function set(next: RestTimer): void {
  state = next;
  listeners.forEach((l) => l());
}

export const restTimer = {
  get,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** A set was logged (or the rest was reset): the rest starts counting from `at`. */
  start(at: number = Date.now()): void {
    write(KEY_STARTED, at);
    set({ ...get(), startedAt: at });
  },
  dismiss(): void {
    write(KEY_STARTED, null);
    set({ ...get(), startedAt: null });
  },
  setTarget(seconds: number): void {
    const targetSeconds = normalizeRestTarget(seconds);
    write(KEY_TARGET, targetSeconds);
    set({ ...get(), targetSeconds });
  },
};

export function useRestTimer(): RestTimer {
  return useSyncExternalStore(restTimer.subscribe, restTimer.get);
}

export const REST_OPTIONS = [
  { value: 60, label: '1:00' },
  { value: 90, label: '1:30' },
  { value: 120, label: '2:00' },
  { value: 180, label: '3:00' },
];
