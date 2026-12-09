import { createContext, useContext, useSyncExternalStore } from 'react';
import { createSyncService, type SyncService, type SyncStatus } from '../workout/application/syncService';
import { createImportService, type ImportService } from '../workout/application/importService';
import { createWorkoutService, type WorkoutService } from '../workout/application/workoutService';
import type { Ports, SetRepository } from '../workout/application/ports';
import { createAccountService, type AccountService, type AccountState } from '../account/application/accountService';
import { createSupabaseAuthGateway, unavailableAuthGateway } from '../account/infrastructure/supabaseAuthGateway';
import { createSupabaseClient } from '../account/infrastructure/supabaseClient';
import { createAppsScriptGateway } from '../workout/infrastructure/appsScriptGateway';
import { createDbSource, type DbEvent } from '../workout/infrastructure/db';
import { createIdbPorts } from '../workout/infrastructure/idbRepositories';
import { createSupabaseSyncGateway, unavailableSyncGateway } from '../workout/infrastructure/supabaseSyncGateway';
import type { WatchActivities } from '../watch/application/ports';
import { createGarminWatchActivities, disabledWatchActivities } from '../watch/infrastructure/garminWatch';
import { notices } from './notices';

export interface Services {
  ports: Ports;
  workout: WorkoutService;
  sync: SyncService;
  account: AccountService;
  /** the owner's watch activities (disabled for everyone else) */
  watch: WatchActivities;
  /** one-shot import of the Google Sheet history */
  importer: ImportService;
}

/** Every local write also nudges the sync service (debounced), without the UI knowing about sync. */
function withSyncTrigger(sets: SetRepository, onChange: () => void): SetRepository {
  return {
    ...sets,
    async save(set) {
      await sets.save(set);
      onChange();
    },
    async append(set) {
      const result = await sets.append(set);
      onChange();
      return result;
    },
    async update(id, now, change) {
      const result = await sets.update(id, now, change);
      if (result) onChange();
      return result;
    },
    async softDelete(id, now) {
      const result = await sets.softDelete(id, now);
      onChange();
      return result;
    },
  };
}

function onDbEvent(event: DbEvent) {
  if (event === 'blocked') notices.show({ text: 'Cerrá las otras pestañas o ventanas de esta app para terminar de actualizarla.' });
  if (event === 'blocking') notices.show({ text: 'La app se actualizó en otra pestaña. Recargá para seguir registrando.', reload: true });
  // 'terminated': nothing to show, the next read or write reopens the database.
}

/** Composition root: the only place that wires IndexedDB / network adapters to the application layer. */
export async function createServices(): Promise<Services> {
  const open = createDbSource(undefined, onDbEvent);
  await open(); // fail here, visibly, if local storage cannot be opened at all
  if (notices.get() && !notices.get()!.reload) notices.dismiss(); // the "blocked" wait is over
  // Ask the browser not to evict the data under storage pressure (it is the only copy until synced).
  void navigator.storage?.persist?.().catch(() => undefined);
  const base = createIdbPorts(open);
  const supabase = createSupabaseClient({
    url: import.meta.env.VITE_SUPABASE_URL,
    publishableKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  });
  const auth = supabase ? createSupabaseAuthGateway(supabase.auth) : unavailableAuthGateway;
  const sync = createSyncService(
    base,
    supabase ? createSupabaseSyncGateway({ rpc: (fn, args) => supabase.rpc(fn, args) }, supabase.auth) : unavailableSyncGateway,
    { user: () => auth.currentUser() },
    { isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false },
  );
  // Signing out clears the account's data from this device (after the session has ended).
  const account = createAccountService(auth, { onSignedOut: (confirmed) => sync.detachAccount(confirmed) });
  // Signing in (or another user, or a lost session) is an explicit sync request: it also lifts a pause.
  account.subscribe(() => void sync.syncNow());
  const ports: Ports = { ...base, sets: withSyncTrigger(base.sets, () => void sync.notifyLocalChange()) };
  const importer = createImportService(base, createAppsScriptGateway(), () => void sync.notifyLocalChange());
  const watch = supabase
    ? createGarminWatchActivities(supabase.functions, () => account.getState().status === 'signed-in')
    : disabledWatchActivities;
  return { ports, workout: createWorkoutService(ports), sync, account, watch, importer };
}

/** Starts sync and wires the browser triggers (app start, back online, app brought to foreground). */
export function attachSyncTriggers(sync: SyncService): () => void {
  // Automatic triggers respect the pause after a permanent error (session ended).
  const onOnline = () => void sync.autoSync();
  const onVisible = () => {
    if (document.visibilityState === 'visible') void sync.autoSync();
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

export function useAccountState(): AccountState {
  const { account } = useServices();
  return useSyncExternalStore(account.subscribe, account.getState);
}
