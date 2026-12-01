import { useEffect, useState } from 'react';

/**
 * True while `on`, and for `ms` after it turns off: keeps content mounted long enough for its
 * closing transition to be seen.
 */
export function useLinger(on: boolean, ms: number): boolean {
  const [shown, setShown] = useState(on);
  if (on && !shown) setShown(true);
  useEffect(() => {
    if (on) return;
    const timer = setTimeout(() => setShown(false), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on || shown;
}
