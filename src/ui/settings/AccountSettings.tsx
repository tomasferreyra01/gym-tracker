import { useState } from 'react';
import { notices } from '../notices';
import { useAccountState, useServices } from '../services';

/**
 * Account: who is signed in, and sign out. Signing in happens on the sign-in screen, which gates
 * the app whenever accounts are available.
 */
export function AccountSettings() {
  const { account, sync } = useServices();
  const state = useAccountState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** sets not uploaded yet, while waiting for the second confirmation of a sign-out */
  const [unsynced, setUnsynced] = useState<number | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Signing out removes the account's sets from this device. Sets that never reached the account
  // would be lost with them, so those need a second, explicit confirmation.
  const signOut = (confirmed: boolean) =>
    run(async () => {
      const { count } = await sync.unsynced(); // waiting to upload plus refused by the server
      if (count > 0 && !confirmed) return setUnsynced(count);
      setUnsynced(null);
      try {
        await account.signOut(count);
      } catch (e) {
        // Signing out flips the app to the sign-in screen and unmounts this view before clearing
        // local data can fail, so the error goes to the app-wide notice, which survives that.
        notices.show({ text: e instanceof Error ? e.message : String(e) });
      }
    });

  if (state.status === 'unavailable') {
    return (
      <section className="section">
        <h2 className="section-label">Cuenta</h2>
        <p className="section-note">Las cuentas no están disponibles en esta versión. Registrar funciona como siempre y queda en este dispositivo.</p>
      </section>
    );
  }

  if (state.status === 'loading' || state.status === 'session-pending') {
    return (
      <section className="section">
        <h2 className="section-label">Cuenta</h2>
        <p className="section-note" role="status">
          {state.status === 'loading' ? 'Restaurando tu sesión…' : 'Estás sin conexión. Tu sesión se renueva cuando vuelvas a conectarte.'}
        </p>
      </section>
    );
  }

  if (state.status === 'signed-in') {
    return (
      <section className="section">
        <h2 className="section-label">Cuenta</h2>
        <dl className="group kv-list">
          <div className="kv">
            <dt>Sesión iniciada como</dt>
            <dd>{state.user.email}</dd>
          </div>
        </dl>
        {unsynced === null ? (
          <button type="button" className="danger sync-save" disabled={busy} onClick={() => void signOut(false)}>
            Cerrar sesión
          </button>
        ) : (
          <>
            <p className="muted sync-message sync-error" role="alert">
              {unsynced === 1 ? 'Todavía no se respaldó 1 serie' : `Todavía no se respaldaron ${unsynced} series`}. Si cerrás sesión ahora, se {unsynced === 1 ? 'borra' : 'borran'} de
              este dispositivo para siempre.
            </p>
            <div className="form-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setUnsynced(null)}>
                Cancelar
              </button>
              <button type="button" className="danger" disabled={busy} onClick={() => void signOut(true)}>
                Cerrar sesión y borrar
              </button>
            </div>
          </>
        )}
        <p className="section-note">Al cerrar sesión, tus series se quitan de este dispositivo. Quedan en tu cuenta.</p>
        {error && (
          <p className="muted sync-message sync-error" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  // Signed out: the sign-in screen is showing instead of the app, so there is nothing to render here.
  return null;
}
