import { useState } from 'react';
import { notices } from '../notices';
import { useAccountState, useServices } from '../services';
import { SyncRows } from './SyncSettings';

/** Sign-out flow of `SignOutSection`: the unsynced-sets confirmation, busy and error state. */
function useSignOut() {
  const { account, sync } = useServices();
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

  return { busy, error, unsynced, signOut, cancel: () => setUnsynced(null) };
}

/**
 * Top of Settings: who is signed in and how sync is doing. Signing in happens on the sign-in
 * screen, which gates the app whenever accounts are available.
 */
export function AccountSection() {
  const state = useAccountState();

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
        {state.status === 'session-pending' && (
          // The user is unknown until the session renews, but sync state (pending, rejected, errors) still matters.
          <div className="group">
            <SyncRows />
          </div>
        )}
      </section>
    );
  }

  if (state.status === 'signed-in') {
    return (
      <section className="section">
        <h2 className="section-label">Cuenta</h2>
        <div className="group">
          <div className="kv">
            <span>Email</span>
            <span className="kv-value kv-email" title={state.user.email}>
              {state.user.email}
            </span>
          </div>
          <SyncRows />
        </div>
      </section>
    );
  }

  // Signed out: the sign-in screen is showing instead of the app, so there is nothing to render here.
  return null;
}

/** Bottom of Settings: sign out, with its unsynced-sets warning and second confirmation. */
export function SignOutSection() {
  const state = useAccountState();
  const { busy, error, unsynced, signOut, cancel } = useSignOut();

  if (state.status !== 'signed-in') return null;

  return (
    <section className="section">
      <h2 className="section-label">Sesión</h2>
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
            <button type="button" className="secondary" disabled={busy} onClick={() => cancel()}>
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
