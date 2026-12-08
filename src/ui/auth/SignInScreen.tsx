import { useEffect, useRef, type FormEvent } from 'react';
import { Brand } from '../shared/Brand';
import { CODE_LENGTH } from './signInLogic';
import { useSignIn } from './useSignIn';

/**
 * Full-screen, mandatory sign-in: an emailed 6-digit code typed here (never a link: on iOS a link
 * opens Safari, whose storage is separate from the installed app).
 */
export function SignInScreen() {
  const s = useSignIn();
  const codeInput = useRef<HTMLInputElement>(null);
  const plural = s.discard && s.discard.count !== 1 ? 'sets' : 'set';
  const pronoun = s.discard && s.discard.count !== 1 ? 'them' : 'it';

  useEffect(() => {
    if (s.step === 'code') codeInput.current?.focus();
  }, [s.step]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (s.busy) return;
    if (s.step === 'email') void s.sendCode();
    else s.submitCode();
  };

  return (
    <main className="signin">
      <div className="signin-card">
        <Brand />
        <h1 className="signin-title">One more set and you&rsquo;re in.</h1>
        <p className="signin-sub">Sign in to back up your training and pick it up on any device.</p>
        <form onSubmit={submit} noValidate>
          {s.step === 'email' ? (
            <>
              <label className="field signin-field">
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
                  value={s.email}
                  onChange={(e) => s.setEmail(e.target.value)}
                />
              </label>
              {s.discard ? (
                <>
                  <p className="signin-message signin-error" role="alert">
                    This device has {s.discard.count} unsynced {plural} from {s.discard.email}. Signing in as someone else deletes {pronoun}. To keep {pronoun},
                    sign in as {s.discard.email} instead.
                  </p>
                  <div className="form-actions">
                    <button type="button" className="secondary" disabled={s.busy} onClick={s.cancelDiscard}>
                      Cancel
                    </button>
                    <button type="button" className="danger" disabled={s.busy} onClick={() => void s.confirmDiscard()}>
                      Delete {s.discard.count} unsynced {plural} and continue
                    </button>
                  </div>
                </>
              ) : (
                <button type="submit" className="primary sync-save" disabled={s.busy || s.email.trim() === ''}>
                  {s.busy ? 'Sending…' : 'Send code'}
                </button>
              )}
            </>
          ) : (
            <>
              <p className="signin-message">
                We sent a 6-digit code to <strong>{s.email.trim()}</strong>. It works for a few minutes.
              </p>
              <label className="code-field">
                <span className="visually-hidden">6-digit code</span>
                <span className="code-boxes" aria-hidden="true">
                  {Array.from({ length: CODE_LENGTH }, (_, i) => (
                    <span key={i} className={`code-box${i === Math.min(s.code.length, CODE_LENGTH - 1) ? ' current' : ''}`}>
                      {s.code[i] ?? ''}
                    </span>
                  ))}
                </span>
                <input
                  ref={codeInput}
                  className="code-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={CODE_LENGTH}
                  value={s.code}
                  disabled={s.busy}
                  onChange={(e) => s.setCode(e.target.value)}
                />
              </label>
              {s.busy && (
                <p className="signin-message" role="status">
                  Checking your code…
                </p>
              )}
              <div className="form-actions">
                <button type="button" className="secondary" disabled={s.busy || s.resendIn > 0} onClick={() => void s.resend()}>
                  {s.resendIn > 0 ? `Resend code in ${s.resendIn}s` : 'Resend code'}
                </button>
                <button type="button" className="secondary" disabled={s.busy} onClick={s.changeEmail}>
                  Use a different email
                </button>
              </div>
            </>
          )}
        </form>
        {s.error && (
          <p className="signin-message signin-error" role="alert">
            {s.error}
          </p>
        )}
        {s.notice && (
          <p className="signin-message" role="status">
            {s.notice}
          </p>
        )}
      </div>
    </main>
  );
}
