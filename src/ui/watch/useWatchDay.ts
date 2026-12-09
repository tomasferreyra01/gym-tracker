import { useEffect, useState } from 'react';
import type { WatchDay } from '../../watch/application/ports';
import { toLocalDate } from '../../workout/domain/dates';
import { useServices } from '../services';

/** Past days do not change: their answer is kept for the session. Today is asked again every time. */
const past = new Map<string, WatchDay>();

/** The watch's day for `date`, fetched while `active`; undefined until the first answer. */
export function useWatchDay(date: string, active: boolean): WatchDay | undefined {
  const { watch } = useServices();
  const [day, setDay] = useState<{ date: string; value: WatchDay }>();

  useEffect(() => {
    if (!active) return;
    const cached = past.get(date);
    if (cached) {
      setDay({ date, value: cached });
      return;
    }
    let live = true;
    void watch.forDay(date).then((value) => {
      if (value.status !== 'error' && date < toLocalDate()) past.set(date, value);
      if (live) setDay({ date, value });
    });
    return () => {
      live = false;
    };
  }, [watch, date, active]);

  // An answer for another date (the day rolled over) is not this day's.
  return day?.date === date ? day.value : undefined;
}
