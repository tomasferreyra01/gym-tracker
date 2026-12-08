import { useState, type FormEvent } from 'react';
import { useAccountState, useServices } from '../services';
import type { ImportSummary } from '../../workout/application/importService';
import { countOf, plural } from '../shared/copy';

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
        summary.skipped > 0 && `${plural(summary.skipped, 'Ya estaba', 'Ya estaban')} ${countOf(summary.skipped, 'serie', 'series')} en este dispositivo`,
        summary.tombstonesSkipped > 0 && `${plural(summary.tombstonesSkipped, 'Quedó afuera', 'Quedaron afuera')} ${countOf(summary.tombstonesSkipped, 'serie borrada', 'series borradas')}`,
        summary.invalid > 0 && `${plural(summary.invalid, 'Se omitió', 'Se omitieron')} ${countOf(summary.invalid, 'fila no válida', 'filas no válidas')}`,
      ].filter(Boolean)
    : [];

  return (
    <section className="section">
      <h2 className="section-label">Importar desde Google Sheet</h2>
      <p className="section-note">
        Traé el historial de tu Sheet anterior a esta app, una sola vez. Se sube a tu cuenta si ya iniciaste sesión; si no, queda en este dispositivo
        y se sube cuando inicies sesión. Nada de este formulario se guarda.
      </p>
      <form className="stack-form" onSubmit={submit} noValidate>
        <div className="group">
          <label className="field">
            <span>URL de Apps Script</span>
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
            {busy ? 'Importando…' : 'Importar'}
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
          {plural(summary.imported, 'Se importó', 'Se importaron')} {countOf(summary.imported, 'serie', 'series')} de tu Sheet.{' '}
          {summary.imported > 0 ? (signedIn ? plural(summary.imported, 'Se subirá', 'Se subirán') + ' a tu cuenta.' : plural(summary.imported, 'Se subirá', 'Se subirán') + ' cuando inicies sesión.') : ''}
          {extra.length > 0 && ` ${extra.join('; ')}.`}
        </p>
      )}
    </section>
  );
}
