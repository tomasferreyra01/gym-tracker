import type { SetEntry, Side } from './types';

/** Order of the sets of one exercise within a day. */
export const bySetOrder = (a: SetEntry, b: SetEntry) => a.setNumber - b.setNumber || a.createdAt - b.createdAt;

const SIDE_PREFIX: Record<Side, string> = { both: '', left: 'L', right: 'R' };

/**
 * What to call each set of one exercise on one day: its position among the sets of the same side
 * ("1", "2", "L1", "R2"). The stored `setNumber` only orders them: deleting a middle set leaves a
 * gap in it, and the gap must not show.
 */
export function setLabels(sets: SetEntry[]): Map<string, string> {
  const seen: Record<Side, number> = { both: 0, left: 0, right: 0 };
  const labels = new Map<string, string>();
  for (const s of [...sets].filter((x) => !x.deleted).sort(bySetOrder)) {
    seen[s.side] += 1;
    labels.set(s.id, `${SIDE_PREFIX[s.side]}${seen[s.side]}`);
  }
  return labels;
}

/** Label the next set logged on `side` will get. */
export function nextSetLabel(sets: SetEntry[], side: Side): string {
  return `${SIDE_PREFIX[side]}${sets.filter((s) => !s.deleted && s.side === side).length + 1}`;
}
