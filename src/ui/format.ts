import type { DayKey, SetEntry } from '../workout/domain/types';

export const DAY_SHORT: Record<DayKey, string> = { mon: 'Lun', tue: 'Mar', wed: 'Mié', thu: 'Jue', fri: 'Vie', sat: 'Sáb', sun: 'Dom' };
export const DAY_LONG: Record<DayKey, string> = { mon: 'Lunes', tue: 'Martes', wed: 'Miércoles', thu: 'Jueves', fri: 'Viernes', sat: 'Sábado', sun: 'Domingo' };

export function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(+n.toFixed(2));
}

const SIDE_LABEL = { both: '', left: 'I ', right: 'D ' } as const;

export function fmtSet(s: Pick<SetEntry, 'weight' | 'unit' | 'reps' | 'side'>): string {
  return `${SIDE_LABEL[s.side]}${fmtNum(s.weight)}${s.unit} × ${s.reps}`;
}

type Segment = Pick<SetEntry, 'weight' | 'unit' | 'reps'>;

/** A drop after `previous`: "57.5 × 6". The unit is named only when it differs from the segment before. */
export function fmtDrop(drop: Segment, previous: Segment): string {
  return `${fmtNum(drop.weight)}${drop.unit === previous.unit ? '' : drop.unit} × ${drop.reps}`;
}

/** A set with its drops on one line: "72.5kg × 9 → 57.5 × 6 → 45 × 6". */
export function fmtSetChain(main: Pick<SetEntry, 'weight' | 'unit' | 'reps' | 'side'>, drops: Segment[]): string {
  return [fmtSet(main), ...drops.map((d, i) => fmtDrop(d, drops[i - 1] ?? main))].join(' → ');
}

export function fmtDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { month: 'short', day: 'numeric' });
}

export const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/**
 * A routine title for display. The seeded ones are stored upper-case ("PUSH") and read calmer in
 * sentence case; a title the user typed with its own capitals ("Upper A") is shown as typed.
 */
export const routineTitle = (title: string) => (title === title.toUpperCase() ? sentenceCase(title) : title);

const PLAIN_NUMBER = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

/**
 * Parse user-typed numeric text: digits with an optional decimal point or comma. Anything else
 * `Number()` would take ("1e9", "0x10", "Infinity", a sign) is not a number here.
 */
export function parseNum(text: string): number | undefined {
  const clean = text.trim();
  return PLAIN_NUMBER.test(clean) ? Number(clean.replace(',', '.')) : undefined;
}

/** Training volume in kg, in tonnes from 1000 kg on ("850 kg", "4.2 t"). */
export function fmtVolume(kg: number): { value: string; unit: 'kg' | 't' } {
  return kg >= 1000 ? { value: (kg / 1000).toFixed(1), unit: 't' } : { value: String(Math.round(kg)), unit: 'kg' };
}

/** A whole-number percentage without its sign ("12%"); the direction is shown by an icon. */
export const fmtPercent = (fraction: number) => `${Math.round(Math.abs(fraction) * 100)}%`;

/** A finished session's length in words: "48 min", "1 h 5 min". */
export function fmtDuration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h} h ${minutes % 60} min` : `${minutes} min`;
}

const RELATIVE = new Intl.RelativeTimeFormat('es-AR', { numeric: 'auto' });

/** How long ago `fromMs` was, in words: "recién", "hace 2 minutos", "hace 3 horas", "ayer". */
export function relativeTime(fromMs: number, nowMs: number): string {
  const minutes = Math.floor((nowMs - fromMs) / 60_000);
  if (minutes < 1) return 'recién'; // also covers a timestamp slightly in the future (clock skew)
  if (minutes < 60) return RELATIVE.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return RELATIVE.format(-hours, 'hour');
  return RELATIVE.format(-Math.floor(hours / 24), 'day');
}

/** A watch activity's length in whole minutes: "45 min", "1 h 39 min". */
export function fmtWatchDuration(seconds: number): string {
  const minutes = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h} h ${minutes % 60} min` : `${minutes} min`;
}

export const fmtCalories = (kcal: number) => `${Math.round(kcal)} kcal`;

/** Heart rate in beats per minute ("ppm" in Spanish). */
export const fmtHeartRate = (bpm: number) => `${Math.round(bpm)} ppm`;
