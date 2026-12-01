import { useCallback, useRef, useState } from 'react';
import { notices } from '../notices';

/**
 * Runs one async action at a time: a second tap while the first is still saving is ignored (no
 * duplicate sets), and a failure is reported to the user instead of vanishing in a dropped promise.
 */
export function useAction(): { busy: boolean; run: (work: () => Promise<void>) => void } {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback((work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    work()
      .catch(notices.reportError)
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  }, []);
  return { busy, run };
}
