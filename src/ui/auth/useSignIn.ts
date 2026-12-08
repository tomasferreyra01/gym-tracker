import { useEffect, useState } from 'react';
import { useServices } from '../services';
import { discardOwnerToConfirm, resendSecondsLeft, sanitizeCode, shouldAutoSubmit } from './signInLogic';

/** The email → code sign-in flow, including the confirmation before another account replaces unsynced data. */
export function useSignIn() {
  const { account, sync } = useServices();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCodeState] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** unsynced sets of a different account found on this device, while waiting for the confirmation to delete them */
  const [discard, setDiscard] = useState<{ count: number; email: string } | null>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Ticks only while a resend countdown is running.
  const counting = sentAt !== null && resendSecondsLeft(sentAt, now) > 0;
  useEffect(() => {
    if (!counting) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [counting]);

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

  const send = (resend: boolean, confirmedDiscard = false) =>
    run(async () => {
      if (!resend && !confirmedDiscard) {
        // Another account signing in replaces this device's data, and sets that never reached the
        // previous account would go with it: say so before sending the code.
        const unsynced = await sync.unsynced();
        const owner = discardOwnerToConfirm(unsynced, email);
        if (owner) {
          setDiscard({ count: unsynced.count, email: owner });
          return;
        }
      }
      if (confirmedDiscard && discard) sync.allowDiscard(discard.count);
      await account.requestCode(email);
      const sent = Date.now();
      setSentAt(sent);
      setNow(sent);
      setDiscard(null);
      setStep('code');
      if (resend) setNotice('Te mandamos un código nuevo.');
    });

  const verify = (value: string) =>
    run(async () => {
      try {
        await account.verifyCode(email, value);
      } catch (e) {
        setCodeState(''); // a wrong code is retyped from scratch
        throw e;
      }
    });

  const setCode = (raw: string) => {
    const next = sanitizeCode(raw);
    setCodeState(next);
    if (shouldAutoSubmit(next, busy)) void verify(next);
  };

  const changeEmail = () => {
    setStep('email');
    setCodeState('');
    setDiscard(null);
    sync.allowDiscard(0);
    setSentAt(null);
    setError(null);
    setNotice(null);
  };

  return {
    step,
    email,
    setEmail,
    code,
    setCode,
    busy,
    error,
    notice,
    discard,
    cancelDiscard: () => {
      setDiscard(null);
      sync.allowDiscard(0);
    },
    resendIn: resendSecondsLeft(sentAt, now),
    sendCode: () => send(false),
    confirmDiscard: () => send(false, true),
    resend: () => send(true),
    submitCode: () => {
      if (!busy && code.length > 0) void verify(code);
    },
    changeEmail,
  };
}
