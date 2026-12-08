import { useState, type FormEvent } from 'react';
import { useAccountState, useServices } from '../services';
import type { ImportSummary } from '../../workout/application/importService';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * One-shot import of the history kept in the old Google Sheet. The URL and token are only held
 * while the form is filled in: nothing is stored.
 */
export function ImportSettings() {
  const { importer } = useServices();
  const signedIn = useAccountState().status === 'signed-in';
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setSummary(null);
    try {
      const result = await importer.importFromSheet({ url, token });
      setSummary(result);
      setToken(''); // the secret is not kept around once it was used
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const extra = summary
    ? [
        summary.skipped > 0 && `${plural(summary.skipped, 'set was', 'sets were')} already on this device`,
        summary.tombstonesSkipped > 0 && `${plural(summary.tombstonesSkipped, 'deleted set', 'deleted sets')} left out`,
        summary.invalid > 0 && `${plural(summary.invalid, 'row was', 'rows were')} not valid and skipped`,
      ].filter(Boolean)
    : [];

  return (
    <section className="section">
      <h2 className="section-label">Import from Google Sheet</h2>
      <p className="section-note">
        Bring the history from your old Sheet into this app, once. It uploads to your account when you are signed in; otherwise it stays on this device
        and uploads when you sign in. Nothing from this form is saved.
      </p>
      <form onSubmit={submit} noValidate>
        <div className="group">
          <label className="field">
            <span>Apps Script URL</span>
            <input
              className="text-input"
              type="url"
              inputMode="url"
              autoComplete="off"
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
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="secondary" disabled={busy || url.trim() === '' || token.trim() === ''}>
            {busy ? 'Importing…' : 'Import'}
          </button>
        </div>
      </form>
      {error && (
        <p className="muted sync-message sync-error" role="alert">
          {error}
        </p>
      )}
      {summary && (
        <p className="muted sync-message" role="status">
          Imported {plural(summary.imported, 'set', 'sets')} from your Sheet.{' '}
          {summary.imported > 0 ? (signedIn ? 'They will upload to your account.' : 'They will upload when you sign in.') : ''}
          {extra.length > 0 && ` ${extra.join('; ')}.`}
        </p>
      )}
    </section>
  );
}
