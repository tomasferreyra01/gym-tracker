import { useState } from 'react';
import { useServices, useSyncStatus } from '../services';

const PHASE_LABELS = {
  disabled: 'Iniciá sesión para respaldar tu entrenamiento',
  idle: 'Al día',
  syncing: 'Sincronizando…',
  offline: 'Sin conexión: se sincroniza al volver',
  error: 'Error',
} as const;

/** Cloud sync of the signed-in account: manual action and status. Signing in lives in the Account section. */
export function SyncSettings() {
  const { sync } = useServices();
  const status = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const onSync = async () => {
    setBusy(true);
    setMessage(null);
    try {
      // The outcome (up to date, offline, paused, last error) is already in the rows below.
      await sync.syncNow();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pendingLabel = status.pending === 1 ? '1 serie esperando' : `${status.pending} series esperando`;
  const statusLabel =
    status.phase === 'idle' && status.pending > 0
      ? pendingLabel
      : status.phase === 'error' && status.stopped
        ? 'En pausa: mirá el error de abajo y tocá Sincronizar ahora'
        : PHASE_LABELS[status.phase];

  return (
    <section className="section">
      <h2 className="section-label">Sincronización</h2>
      <div className="form-actions">
        <button type="button" className="secondary" disabled={busy || status.phase === 'disabled' || status.phase === 'syncing'} onClick={onSync}>
          Sincronizar ahora
        </button>
      </div>
      {message && (
        <p className="muted sync-message" role="status">
          {message}
        </p>
      )}
      <dl className="group kv-list">
        <div className="kv">
          <dt>Estado</dt>
          <dd>{statusLabel}</dd>
        </div>
        <div className="kv">
          <dt>Última sincronización</dt>
          <dd>{status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString('es-AR') : 'Nunca'}</dd>
        </div>
        <div className="kv">
          <dt>Pendientes</dt>
          <dd>{status.pending}</dd>
        </div>
        {status.rejectedSets > 0 && (
          <div className="kv">
            <dt>No aceptadas</dt>
            <dd className="sync-error">
              {status.rejectedSets === 1 ? '1 serie fue rechazada' : `${status.rejectedSets} series fueron rechazadas`} por el servidor
              {status.rejectedReason ? ` (${status.rejectedReason})` : ''} y {status.rejectedSets === 1 ? 'está' : 'están'} solo en este dispositivo
            </dd>
          </div>
        )}
        {status.ignoredRows > 0 && (
          <div className="kv">
            <dt>Filas ignoradas</dt>
            <dd className="sync-error">
              {status.ignoredRows === 1 ? '1 fila de tu cuenta no es una serie válida y se omitió' : `${status.ignoredRows} filas de tu cuenta no son series válidas y se omitieron`}
            </dd>
          </div>
        )}
        {status.lastError && (
          <div className="kv">
            <dt>Último error</dt>
            <dd className="sync-error">{status.lastError}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
