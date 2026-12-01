import { useEffect, useState } from 'react';
import { msUntilNextLocalDay, toLocalDate } from '../workout/domain/dates';

/**
 * Today's local date, kept current while the app stays open: an installed PWA is resumed, not
 * relaunched, so the date is re-read at midnight and whenever the app returns to the foreground
 * (timers do not run while iOS has it suspended).
 */
export function useToday(): string {
  const [date, setDate] = useState(() => toLocalDate());
  useEffect(() => {
    const check = () => setDate(toLocalDate()); // same value -> no re-render
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        check();
        arm();
      }, msUntilNextLocalDay());
    };
    arm();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
    };
  }, []);
  return date;
}
