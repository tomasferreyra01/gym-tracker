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

/** Template titles are stored upper-case ("PUSH"); headings read calmer in sentence case. */
export const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

const PLAIN_NUMBER = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

/**
 * Parse user-typed numeric text: digits with an optional decimal point or comma. Anything else
 * `Number()` would take ("1e9", "0x10", "Infinity", a sign) is not a number here.
 */
export function parseNum(text: string): number | undefined {
  const clean = text.trim();
  return PLAIN_NUMBER.test(clean) ? Number(clean.replace(',', '.')) : undefined;
}
