import { useState } from 'react';
import { useServices, useSyncStatus } from '../services';
import { RefreshIcon } from '../shared/icons';
import { useNow } from '../shared/useNow';
import { syncRowView } from './syncRow';

/** How often the "hace 2 min" text refreshes while Settings is open. */
const TICK_MS = 30_000;

/**
 * Rows of the account group describing cloud sync: one tappable status row (tap = sync now), then
 * the pending count, rejected sets and the last error, each only when there is something to say.
 */
export function SyncRows() {
  const { sync } = useServices();
  const status = useSyncStatus();
  const now = useNow(true, TICK_MS);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const onSync = async () => {
    if (busy || status.phase === 'syncing') return; // aria-disabled does not block clicks by itself
    setBusy(true);
    setMessage(null);
    try {
      // The outcome (up to date, offline, paused, last error) is already in the rows.
      await sync.syncNow();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const view = syncRowView(status, now);
  const inFlight = busy || status.phase === 'syncing';
  const absolute = status.lastSyncAt === undefined ? undefined : `Última sincronización: ${new Date(status.lastSyncAt).toLocaleString('es-AR')}`;

  return (
    <>
      <button
        type="button"
        className="row sync-row"
        // aria-disabled (not disabled) while syncing: keeps focus and full-contrast text on every auto-sync
        aria-disabled={inFlight || undefined}
        disabled={view.disabled && status.phase !== 'syncing'}
        onClick={onSync}
        title={absolute}
      >
        <span>Sincronización</span>
        <span className="kv-value">
          {view.problem ? '⚠ ' : ''}
          {view.text}
        </span>
        <span className="sync-row-icon">
          <RefreshIcon size={18} />
        </span>
      </button>
      {/* Phase only: the relative time would be re-announced on every tick. */}
      <span className="visually-hidden" role="status">
        {view.announce}
      </span>
      {status.pending > 0 && (
        <div className="kv">
          <span>Pendientes</span>
          <span className="kv-value">{status.pending === 1 ? '1 serie pendiente' : `${status.pending} series pendientes`}</span>
        </div>
      )}
      {status.rejectedSets > 0 && (
        <div className="kv">
          <span>No aceptadas</span>
          <span className="kv-value sync-error">
            {status.rejectedSets === 1 ? '1 serie fue rechazada' : `${status.rejectedSets} series fueron rechazadas`} por el servidor
            {status.rejectedReason ? ` (${status.rejectedReason})` : ''} y {status.rejectedSets === 1 ? 'está' : 'están'} solo en este dispositivo
          </span>
        </div>
      )}
      {status.ignoredRows > 0 && (
        <div className="kv">
          <span>Filas ignoradas</span>
          <span className="kv-value sync-error">
            {status.ignoredRows === 1 ? '1 fila de tu cuenta no es una serie válida y se omitió' : `${status.ignoredRows} filas de tu cuenta no son series válidas y se omitieron`}
          </span>
        </div>
      )}
      {status.lastError && (
        <div className="kv">
          <span>Último error</span>
          <span className="kv-value sync-error">{status.lastError}</span>
        </div>
      )}
      {message && (
        <div className="kv" role="status">
          <span>Error</span>
          <span className="kv-value sync-error">{message}</span>
        </div>
      )}
    </>
  );
}
