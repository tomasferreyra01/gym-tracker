import { describe, expect, it } from 'vitest';
import type { WatchRange } from '../../watch/application/ports';
import { missingDates, spansOf, storable } from './watchCache';

describe('missingDates', () => {
  it('skips cached and already fetched days, dedupes and sorts', () => {
    const cache = new Map([['2026-12-01', []]]);
    const fetched = new Map([['2026-12-08', []]]);
    expect(missingDates(['2026-12-08', '2026-12-03', '2026-12-01', '2026-12-03', '2026-11-20'], cache, fetched)).toEqual(['2026-11-20', '2026-12-03']);
  });
  it('is empty when everything is known', () => {
    expect(missingDates(['2026-12-01'], new Map([['2026-12-01', []]]), new Map())).toEqual([]);
  });
});

describe('spansOf', () => {
  it('covers the earliest to the latest in one request', () => {
    expect(spansOf(['2026-12-03', '2026-11-20', '2026-12-08'])).toEqual([{ from: '2026-11-20', to: '2026-12-08' }]);
    expect(spansOf(['2026-12-08'])).toEqual([{ from: '2026-12-08', to: '2026-12-08' }]);
  });
  it('splits far-apart days so no request exceeds 92 days', () => {
    // 2026-09-07 .. 2026-12-08 is 93 days inclusive: too wide for one request.
    expect(spansOf(['2026-12-08', '2026-12-01', '2026-09-07'])).toEqual([
      { from: '2026-09-07', to: '2026-12-01' },
      { from: '2026-12-08', to: '2026-12-08' },
    ]);
    expect(spansOf(['2026-09-08', '2026-12-08'])).toHaveLength(1); // exactly 92 days inclusive
  });
  it('is empty for no dates', () => {
    expect(spansOf([])).toEqual([]);
  });
});

describe('storable', () => {
  const ok: WatchRange = { status: 'ok', byDay: { '2026-12-01': [{ id: '1', name: 'Fuerza', start: '2026-12-01 18:00:00', durationSec: 60 }] } };

  it('keeps past days (empty ones too) and never today or later', () => {
    const kept = storable(['2026-12-01', '2026-12-02', '2026-12-08'], ok, '2026-12-08');
    expect(kept.map(([d]) => d)).toEqual(['2026-12-01', '2026-12-02']);
    expect(kept[0][1]).toHaveLength(1);
    expect(kept[1][1]).toEqual([]);
  });
  it('keeps nothing for disabled or error answers', () => {
    expect(storable(['2026-12-01'], { status: 'disabled' }, '2026-12-08')).toEqual([]);
    expect(storable(['2026-12-01'], { status: 'error', reason: 'unavailable' }, '2026-12-08')).toEqual([]);
  });
  it('uses the day the request was made: a request for "today" sent before midnight is not stored', () => {
    // Made at 23:59 on the 8th; it resolves after midnight, but `today` was read at request time.
    expect(storable(['2026-12-08'], ok, '2026-12-08')).toEqual([]);
    expect(storable(['2026-12-08'], ok, '2026-12-09').map(([d]) => d)).toEqual(['2026-12-08']);
  });
});
