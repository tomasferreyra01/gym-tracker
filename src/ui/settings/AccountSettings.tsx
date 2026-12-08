import { useState, type FormEvent } from 'react';
import { useAccountState, useServices } from '../services';

/**
 * Account: sign in with an emailed 6-digit code typed here (never a link: on iOS a link opens
 * Safari, whose storage is separate from the installed app). The app works without an account;
 * an account only turns on cloud backup.
 */
export function AccountSettings() {
  const { account, ports } = useServices();
  const state = useAccountState();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** sets not uploaded yet, while waiting for the second confirmation of a sign-out */
  const [unsynced, setUnsynced] = useState<number | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const send = (resend: boolean) =>
    run(async () => {
      await account.requestCode(email);
      setStep('code');
      if (resend) setNotice('A new code is on its way.');
    });

  const verify = () =>
    run(async () => {
      await account.verifyCode(email, code);
      setStep('email');
      setCode('');
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) void (step === 'email' ? send(false) : verify());
  };

  // Signing out removes the account's sets from this device. Sets that never reached the account
  // would be lost with them, so those need a second, explicit confirmation.
  const signOut = (confirmed: boolean) =>
    run(async () => {
      const pending = await ports.outbox.count();
      if (pending > 0 && !confirmed) return setUnsynced(pending);
      setUnsynced(null);
      await account.signOut();
    });

  if (state.status === 'unavailable') {
    return (
      <section className="section">
        <h2 className="section-label">Account</h2>
        <p className="section-note">Accounts are not available in this build. Logging works as usual and stays on this device.</p>
      </section>
    );
  }

  if (state.status === 'loading') {
    return (
      <section className="section">
        <h2 className="section-label">Account</h2>
        <p className="section-note" role="status">
          Restoring your session…
        </p>
      </section>
    );
  }

  if (state.status === 'signed-in') {
    return (
      <section className="section">
        <h2 className="section-label">Account</h2>
        <dl className="group kv-list">
          <div className="kv">
            <dt>Signed in as</dt>
            <dd>{state.user.email}</dd>
          </div>
        </dl>
        {unsynced === null ? (
          <button type="button" className="danger sync-save" disabled={busy} onClick={() => void signOut(false)}>
            Sign out
          </button>
        ) : (
          <>
            <p className="muted sync-message sync-error" role="alert">
              {unsynced === 1 ? '1 set has' : `${unsynced} sets have`} not been backed up yet. Signing out now deletes {unsynced === 1 ? 'it' : 'them'} from
              this device for good.
            </p>
            <div className="form-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setUnsynced(null)}>
                Cancel
              </button>
              <button type="button" className="danger" disabled={busy} onClick={() => void signOut(true)}>
                Sign out and delete
              </button>
            </div>
          </>
        )}
        <p className="section-note">Signing out removes your sets from this device. They stay in your account.</p>
        {error && (
          <p className="muted sync-message sync-error" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="section">
      <h2 className="section-label">Account</h2>
      <form onSubmit={submit} noValidate>
        <div className="group">
          <label className="field">
            <span>Email</span>
            <input
              className="text-input"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="you@example.com"
              value={email}
              readOnly={step === 'code'}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {step === 'code' && (
            <label className="field">
              <span>6-digit code</span>
              <input
                className="text-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </label>
          )}
        </div>
        {step === 'email' ? (
          <button type="submit" className="primary sync-save" disabled={busy || email.trim() === ''}>
            Send code
          </button>
        ) : (
          <>
            <button type="submit" className="primary sync-save" disabled={busy || code.length !== 6}>
              Sign in
            </button>
            <div className="form-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => void send(true)}>
                Resend code
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setStep('email');
                  setCode('');
                  setError(null);
                  setNotice(null);
                }}
              >
                Change email
              </button>
            </div>
          </>
        )}
      </form>
      {error && (
        <p className="muted sync-message sync-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="muted sync-message" role="status">
          {notice}
        </p>
      )}
      <p className="section-note">
        {step === 'code'
          ? 'We emailed you a 6-digit code. Type it here; it works for a few minutes.'
          : 'Sign in to back up your training and open it on other devices. Logging works without an account too.'}
      </p>
    </section>
  );
}
