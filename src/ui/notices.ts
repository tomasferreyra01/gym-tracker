import { useSyncExternalStore } from 'react';

/** Something the user must know about wherever they are in the app (shown as a banner). */
export interface Notice {
  text: string;
  /** offer a "Reload" button instead of "Dismiss" */
  reload?: boolean;
}

let current: Notice | null = null;
const listeners = new Set<() => void>();

function set(next: Notice | null) {
  current = next;
  listeners.forEach((l) => l());
}

function describe(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'el dispositivo se quedó sin espacio';
  return error instanceof Error ? error.message || error.name : String(error);
}

export const notices = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  show: (notice: Notice) => set(notice),
  dismiss: () => set(null),
  /** A local write (or anything else the user started) failed: say so instead of losing it silently. */
  reportError(error: unknown) {
    console.error(error);
    // A pending "reload" notice explains the failure better than the error it causes.
    if (!current?.reload) set({ text: `No se pudo guardar tu último cambio (${describe(error)}). Revisalo y probá de nuevo.` });
  },
};

export function useNotice(): Notice | null {
  return useSyncExternalStore(notices.subscribe, notices.get);
}
