import type { SetEntry, Side } from './types';

/** Order of the sets of one exercise within a day; the segments of a drop set follow their main one. */
export const bySetOrder = (a: SetEntry, b: SetEntry) => a.setNumber - b.setNumber || (a.drop ?? 0) - (b.drop ?? 0) || a.createdAt - b.createdAt;

/** Most drop segments one set can have (the Apps Script refuses more, see `invalidField` in Code.gs). */
export const MAX_DROPS = 20;

/** A segment of a drop set after the main one. */
export const isDrop = (s: Pick<SetEntry, 'drop'>) => (s.drop ?? 0) > 0;

/**
 * The live sets that count as sets: main segments only. This is what "sets done", set numbers,
 * records and charts are made of; volume alone also counts the drops.
 */
export const mainSets = (sets: SetEntry[]) => sets.filter((s) => !s.deleted && !isDrop(s));

/** One set as it was done: its main segment and the drops that followed it, in order. */
export interface SetGroup {
  main: SetEntry;
  drops: SetEntry[];
}

/**
 * The live sets of ONE exercise on ONE day as sets with their drops. A drop belongs to the main
 * segment of its side and number (the latest one logged before it, should two share a number
 * after a merge of two devices). A drop whose main segment is gone still shows, heading its own
 * group, so it can be seen and removed.
 */
export function groupSets(sets: SetEntry[]): SetGroup[] {
  const live = sets.filter((s) => !s.deleted).sort(bySetOrder);
  const groups: SetGroup[] = live.filter((s) => !isDrop(s)).map((main) => ({ main, drops: [] }));
  for (const drop of live.filter(isDrop)) {
    const mine = groups.filter((g) => g.main.side === drop.side && g.main.setNumber === drop.setNumber);
    const group = mine.filter((g) => g.main.createdAt <= drop.createdAt).pop() ?? mine[0];
    if (group) group.drops.push(drop);
    else groups.push({ main: drop, drops: [] });
  }
  return groups.sort((a, b) => bySetOrder(a.main, b.main));
}

/** Display prefix of a side in a set label: "I" is izquierda (left), "D" derecha (right). */
export const SIDE_PREFIX: Record<Side, string> = { both: '', left: 'I', right: 'D' };

/** Orders set labels as both sides' sets first, then left, then right, each by position (independent of the prefix letters). */
export function compareLabels(a: string, b: string): number {
  const rank = (label: string) => (label.startsWith(SIDE_PREFIX.left) ? 1 : label.startsWith(SIDE_PREFIX.right) ? 2 : 0);
  return rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true });
}

/**
 * What to call each set of one exercise on one day: its position among the sets of the same side
 * ("1", "2", "I1", "D2"). The stored `setNumber` only orders them: deleting a middle set leaves a
 * gap in it, and the gap must not show. Drops carry no label of their own: they are part of a set.
 */
export function setLabels(sets: SetEntry[]): Map<string, string> {
  const seen: Record<Side, number> = { both: 0, left: 0, right: 0 };
  const labels = new Map<string, string>();
  for (const { main } of groupSets(sets)) {
    seen[main.side] += 1;
    labels.set(main.id, `${SIDE_PREFIX[main.side]}${seen[main.side]}`);
  }
  return labels;
}

/** Label the next set logged on `side` will get. */
export function nextSetLabel(sets: SetEntry[], side: Side): string {
  return `${SIDE_PREFIX[side]}${mainSets(sets).filter((s) => s.side === side).length + 1}`;
}
