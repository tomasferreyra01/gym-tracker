import { useEffect, useRef, type FormEvent } from 'react';
import { Brand } from '../shared/Brand';
import { countOf, plural } from '../shared/copy';
import { CODE_LENGTH } from './signInLogic';
import { useSignIn } from './useSignIn';

/**
 * Full-screen, mandatory sign-in: an emailed 6-digit code typed here (never a link: on iOS a link
 * opens Safari, whose storage is separate from the installed app).
 */
export function SignInScreen() {
  const s = useSignIn();
  const codeInput = useRef<HTMLInputElement>(null);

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
        <h1 className="signin-title">Una serie más y entrás.</h1>
        <p className="signin-sub">Ingresá para respaldar tu entrenamiento y seguirlo desde cualquier dispositivo.</p>
        <form onSubmit={submit} noValidate>
          {s.step === 'email' ? (
            <>
              <label className="field signin-field">
                <span>Mail</span>
                <input
                  className="text-input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="vos@ejemplo.com"
                  value={s.email}
                  onChange={(e) => s.setEmail(e.target.value)}
                />
              </label>
              {s.discard ? (
                <>
                  <p className="signin-message signin-error" role="alert">
                    Este dispositivo tiene {countOf(s.discard.count, 'serie', 'series')} sin sincronizar de {s.discard.email}. Si ingresás con otra cuenta, se{' '}
                    {plural(s.discard.count, 'borra', 'borran')}. Para conservarla{s.discard.count === 1 ? '' : 's'}, ingresá con {s.discard.email}.
                  </p>
                  <div className="form-actions">
                    <button type="button" className="secondary" disabled={s.busy} onClick={s.cancelDiscard}>
                      Cancelar
                    </button>
                    <button type="button" className="danger" disabled={s.busy} onClick={() => void s.confirmDiscard()}>
                      Borrar {countOf(s.discard.count, 'serie', 'series')} sin sincronizar y continuar
                    </button>
                  </div>
                </>
              ) : (
                <button type="submit" className="primary sync-save" disabled={s.busy || s.email.trim() === ''}>
                  {s.busy ? 'Enviando…' : 'Enviar código'}
                </button>
              )}
            </>
          ) : (
            <>
              <p className="signin-message">
                Te enviamos un código de 6 dígitos a <strong>{s.email.trim()}</strong>. Sirve por unos minutos.
              </p>
              <label className="code-field">
                <span className="visually-hidden">Código de 6 dígitos</span>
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
                  value={s.code}
                  readOnly={s.busy}
                  onChange={(e) => s.setCode(e.target.value)}
                />
              </label>
              {s.busy && (
                <p className="signin-message" role="status">
                  Verificando tu código…
                </p>
              )}
              <div className="form-actions">
                <button type="button" className="secondary" disabled={s.busy || s.resendIn > 0} onClick={() => void s.resend()}>
                  {s.resendIn > 0 ? `Reenviar código en ${s.resendIn} s` : 'Reenviar código'}
                </button>
                <button type="button" className="secondary" disabled={s.busy} onClick={s.changeEmail}>
                  Usar otro mail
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
