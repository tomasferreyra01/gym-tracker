import { useEffect, useMemo, useRef, useState } from 'react';
import type { WatchRange } from '../../watch/application/ports';
import type { WatchActivity } from '../../watch/domain/activity';
import { toLocalDate } from '../../workout/domain/dates';
import { useServices } from '../services';
import { missingDates, spansOf, storable } from './watchCache';

/** Past days do not change: their answer is kept for the session. Today is asked again on each activation. */
const past = new Map<string, WatchActivity[]>();

/**
 * The watch's activities for `dates`, fetched while `active` with ONE request for the span of the
 * days not known yet. undefined until the first answer.
 */
export function useWatchDays(dates: readonly string[], active: boolean): WatchRange | undefined {
  const { watch } = useServices();
  const [range, setRange] = useState<WatchRange>();
  /** days fetched since the screen became active (so today is not asked again while it stays shown) */
  const fetched = useRef(new Map<string, WatchActivity[]>());
  const key = useMemo(() => [...new Set(dates)].sort().join(','), [dates]);

  useEffect(() => {
    if (!active) {
      fetched.current.clear();
      return;
    }
    const wanted = key ? key.split(',') : [];
    const view = (): WatchRange => ({ status: 'ok', byDay: Object.fromEntries(wanted.map((d) => [d, past.get(d) ?? fetched.current.get(d) ?? []])) });
    const missing = missingDates(wanted, past, fetched.current);
    const spans = spansOf(missing);
    if (spans.length === 0) {
      if (wanted.length > 0) setRange(view());
      return;
    }
    const today = toLocalDate(); // decided now, not when the answer arrives
    let live = true;
    void Promise.all(spans.map((span) => watch.forRange(span.from, span.to))).then((results) => {
      const failure = results.find((r) => r.status !== 'ok');
      if (!failure) {
        const byDay = Object.assign({}, ...results.map((r) => (r.status === 'ok' ? r.byDay : {})));
        const merged: WatchRange = { status: 'ok', byDay };
        for (const [d, list] of storable(missing, merged, today)) past.set(d, list);
        for (const d of missing) fetched.current.set(d, byDay[d] ?? []);
      }
      if (live) setRange(failure ?? view());
    });
    return () => {
      live = false;
    };
  }, [watch, key, active]);

  return range;
}
