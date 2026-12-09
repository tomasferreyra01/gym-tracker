import type { WatchRange } from '../../watch/application/ports';
import type { WatchActivity } from '../../watch/domain/activity';

/** Days to ask for: not cached and not already fetched during this activation (today is never cached). */
export function missingDates(dates: readonly string[], cache: ReadonlyMap<string, unknown>, fetched: ReadonlyMap<string, unknown>): string[] {
  return [...new Set(dates)].filter((d) => !cache.has(d) && !fetched.has(d)).sort();
}

export const MAX_SPAN_DAYS = 92; // the function refuses wider ranges

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/**
 * The requests that cover `dates`: each spans its earliest to its latest day (the gaps in between are
 * cheap to include) and stays within the function's limit, so far-apart days become separate requests.
 */
export function spansOf(dates: readonly string[]): { from: string; to: string }[] {
  const spans: { from: string; to: string; days: string[] }[] = [];
  for (const d of [...dates].sort()) {
    const last = spans[spans.length - 1];
    if (last && dayNumber(d) - dayNumber(last.from) + 1 <= MAX_SPAN_DAYS) last.to = d;
    else spans.push({ from: d, to: d, days: [] });
  }
  return spans.map(({ from, to }) => ({ from, to }));
}

/**
 * The days of an answer worth keeping for the session. `today` is read when the request was MADE:
 * a request sent just before midnight must not cache a day that was still today. Only `ok` answers
 * are kept: `disabled` may be a session not restored yet or a function not deployed yet.
 */
export function storable(requested: readonly string[], result: WatchRange, today: string): [string, WatchActivity[]][] {
  if (result.status !== 'ok') return [];
  return requested.filter((d) => d < today).map((d) => [d, result.byDay[d] ?? []]);
}
