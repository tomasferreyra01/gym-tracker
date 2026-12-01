import { useEffect, useState } from 'react';

/**
 * The current time, refreshed every `ms` while `running` and the page is visible. Timers do not
 * fire while the app is in the background, so the value is also refreshed the moment it returns:
 * whatever is derived from it must be computed from timestamps, never by counting ticks.
 */
export function useNow(running: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const sync = () => {
      stop();
      if (document.visibilityState !== 'visible') return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), ms);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [running, ms]);
  return now;
}
