import { createContext, useContext, useSyncExternalStore } from 'react';
import { createSyncService, type SyncService, type SyncStatus } from '../workout/application/syncService';
import { createWorkoutService, type WorkoutService } from '../workout/application/workoutService';
import type { Ports, SetRepository } from '../workout/application/ports';
import { createAppsScriptGateway } from '../workout/infrastructure/appsScriptGateway';
import { openGymDb } from '../workout/infrastructure/db';
import { createIdbPorts } from '../workout/infrastructure/idbRepositories';

export interface Services {
  ports: Ports;
  workout: WorkoutService;
  sync: SyncService;
}

/** Every local write also nudges the sync service (debounced), without the UI knowing about sync. */
function withSyncTrigger(sets: SetRepository, onChange: () => void): SetRepository {
  return {
    ...sets,
    async save(set) {
      await sets.save(set);
      onChange();
    },
    async softDelete(id, now) {
      const result = await sets.softDelete(id, now);
      onChange();
      return result;
    },
  };
}

/** Composition root: the only place that wires IndexedDB / network adapters to the application layer. */
export async function createServices(): Promise<Services> {
  const db = await openGymDb();
  const base = createIdbPorts(db);
  const sync = createSyncService(base, createAppsScriptGateway(), {
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  });
  const ports: Ports = { ...base, sets: withSyncTrigger(base.sets, () => void sync.notifyLocalChange()) };
  return { ports, workout: createWorkoutService(ports), sync };
}

/** Starts sync and wires the browser triggers (app start, back online, app brought to foreground). */
export function attachSyncTriggers(sync: SyncService): () => void {
  const onOnline = () => void sync.syncNow();
  const onVisible = () => {
    if (document.visibilityState === 'visible') void sync.syncNow();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  void sync.start();
  return () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
    sync.stop();
  };
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const s = useContext(ServicesContext);
  if (!s) throw new Error('ServicesContext missing');
  return s;
}

export function useSyncStatus(): SyncStatus {
  const { sync } = useServices();
  return useSyncExternalStore(sync.subscribe, sync.getStatus);
}
