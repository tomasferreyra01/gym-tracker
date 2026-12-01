import type { SetEntry } from '../workout/domain/types';

export function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(+n.toFixed(2));
}

const SIDE_LABEL = { both: '', left: 'L ', right: 'R ' } as const;

export function fmtSet(s: Pick<SetEntry, 'weight' | 'unit' | 'reps' | 'side'>): string {
  return `${SIDE_LABEL[s.side]}${fmtNum(s.weight)}${s.unit} × ${s.reps}`;
}

export function fmtDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Parse user-typed numeric text (accepts comma decimals). Returns undefined if not a number. */
export function parseNum(text: string): number | undefined {
  const n = Number(text.replace(',', '.').trim());
  return text.trim() !== '' && Number.isFinite(n) ? n : undefined;
}
