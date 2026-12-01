import { useEffect, useState } from 'react';

/**
 * Two-step confirmation without a dialog: the first tap arms the action, a second tap within
 * `timeoutMs` runs it, and otherwise it disarms itself.
 */
export function useConfirm(action: () => void, timeoutMs = 4000): { armed: boolean; trigger: () => void; cancel: () => void } {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), timeoutMs);
    return () => clearTimeout(timer);
  }, [armed, timeoutMs]);
  return {
    armed,
    trigger() {
      if (!armed) return setArmed(true);
      setArmed(false);
      action();
    },
    cancel: () => setArmed(false),
  };
}
