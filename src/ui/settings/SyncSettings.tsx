import { useEffect, useState } from 'react';
import { useServices, useSyncStatus } from '../services';

const PHASE_LABELS = {
  disabled: 'Not set up',
  idle: 'Up to date',
  syncing: 'Syncing…',
  offline: 'Offline — will sync when back online',
  error: 'Error',
} as const;

/** Google Sheets sync: connection details (kept on this device), manual actions and status. */
export function SyncSettings() {
  const { sync } = useServices();
  const status = useSyncStatus();
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [saved, setSaved] = useState({ url: '', token: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void sync.getConfig().then((c) => {
      setUrl(c.url);
      setToken(c.token);
      setSaved(c);
    });
  }, [sync]);

  const dirty = url.trim() !== saved.url || token.trim() !== saved.token;
  const filled = url.trim() !== '' && token.trim() !== '';

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await work());
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    await sync.saveConfig({ url, token });
    setSaved(await sync.getConfig());
  };

  const onTest = () =>
    run(async () => {
      const result = await sync.testConnection({ url, token });
      return result.ok ? 'Connection OK' : `Connection failed: ${result.error}`;
    });

  const onSave = () =>
    run(async () => {
      await save();
      void sync.syncNow();
      return 'Saved';
    });

  const onSync = () =>
    run(async () => {
      if (dirty) await save();
      const result = await sync.syncNow();
      return result.phase === 'error' ? `Sync failed: ${result.lastError ?? 'unknown error'}` : PHASE_LABELS[result.phase];
    });

  const pendingLabel = status.pending === 1 ? '1 set waiting' : `${status.pending} sets waiting`;
  const statusLabel =
    status.phase === 'idle' && status.pending > 0
      ? pendingLabel
      : status.phase === 'error' && status.stopped
        ? 'Stopped — fix the problem below, then Sync now'
        : PHASE_LABELS[status.phase];

  return (
    <section className="section">
      <h2 className="section-label">Google Sheets sync</h2>
      <div className="group">
        <label className="field">
          <span>Apps Script URL</span>
          <input
            className="text-input"
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://script.google.com/macros/s/…/exec"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Token</span>
          <input
            className="text-input"
            type="password"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Same value as SYNC_TOKEN"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
      </div>
      <button type="button" className="primary sync-save" disabled={busy || !dirty} onClick={onSave}>
        Save
      </button>
      <div className="form-actions">
        <button type="button" className="secondary" disabled={busy || !filled} onClick={onTest}>
          Test connection
        </button>
        <button type="button" className="secondary" disabled={busy || !filled || status.phase === 'syncing'} onClick={onSync}>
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
              {status.rejectedSets} {status.rejectedSets === 1 ? 'set was' : 'sets were'} refused by the Sheet
              {status.rejectedReason ? ` (${status.rejectedReason})` : ''} and {status.rejectedSets === 1 ? 'is' : 'are'} only on this device
            </dd>
          </div>
        )}
        {status.ignoredRows > 0 && (
          <div className="kv">
            <dt>Ignored rows</dt>
            <dd className="sync-error">
              {status.ignoredRows} in the Sheet {status.ignoredRows === 1 ? 'is not a valid set' : 'are not valid sets'} (edited by hand?)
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
