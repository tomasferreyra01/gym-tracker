import { useState } from 'react';
import { useServices, useSyncStatus } from '../services';

const PHASE_LABELS = {
  disabled: 'Sign in to back up your training',
  idle: 'Up to date',
  syncing: 'Syncing…',
  offline: 'Offline — will sync when back online',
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
      const result = await sync.syncNow();
      setMessage(result.phase === 'error' ? `Sync failed: ${result.lastError ?? 'unknown error'}` : PHASE_LABELS[result.phase]);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pendingLabel = status.pending === 1 ? '1 set waiting' : `${status.pending} sets waiting`;
  const statusLabel =
    status.phase === 'idle' && status.pending > 0
      ? pendingLabel
      : status.phase === 'error' && status.stopped
        ? 'Paused — see the error below, then Sync now'
        : PHASE_LABELS[status.phase];

  return (
    <section className="section">
      <h2 className="section-label">Sync</h2>
      <div className="form-actions">
        <button type="button" className="secondary" disabled={busy || status.phase === 'disabled' || status.phase === 'syncing'} onClick={onSync}>
          Sync now
        </button>
      </div>
      {message && (
        <p className="muted sync-message" role="status">
          {message}
        </p>
      )}
      <dl className="group kv-list">
        <div className="kv">
          <dt>Status</dt>
          <dd>{statusLabel}</dd>
        </div>
        <div className="kv">
          <dt>Last sync</dt>
          <dd>{status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString() : 'Never'}</dd>
        </div>
        <div className="kv">
          <dt>Pending</dt>
          <dd>{status.pending}</dd>
        </div>
        {status.rejectedSets > 0 && (
          <div className="kv">
            <dt>Not accepted</dt>
            <dd className="sync-error">
              {status.rejectedSets} {status.rejectedSets === 1 ? 'set was' : 'sets were'} refused by the server
              {status.rejectedReason ? ` (${status.rejectedReason})` : ''} and {status.rejectedSets === 1 ? 'is' : 'are'} only on this device
            </dd>
          </div>
        )}
        {status.ignoredRows > 0 && (
          <div className="kv">
            <dt>Ignored rows</dt>
            <dd className="sync-error">
              {status.ignoredRows} from your account {status.ignoredRows === 1 ? 'is not a valid set' : 'are not valid sets'} and {status.ignoredRows === 1 ? 'was' : 'were'} skipped
            </dd>
          </div>
        )}
        {status.lastError && (
          <div className="kv">
            <dt>Last error</dt>
            <dd className="sync-error">{status.lastError}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
