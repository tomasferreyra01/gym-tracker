import { normalizeName } from './units';
import type { DayTemplate, SetEntry } from './types';

/** Distinct exercise names (templates first, then logged), de-duplicated by normalized form. */
export function buildCatalog(templates: DayTemplate[], sets: SetEntry[]): string[] {
  const seen = new Map<string, string>();
  const add = (name: string) => {
    const clean = name.trim();
    const key = normalizeName(clean);
    if (key && !seen.has(key)) seen.set(key, clean);
  };
  templates.forEach((t) => t.exercises.forEach(add));
  [...sets].sort((a, b) => a.createdAt - b.createdAt).forEach((s) => add(s.exercise));
  return [...seen.values()];
}

/**
 * Autocomplete: prefix matches first, then word-prefix, then substring; accent/case-insensitive.
 * Empty query returns the first `limit` names.
 */
export function searchCatalog(catalog: string[], query: string, limit = 8): string[] {
  const q = normalizeName(query);
  if (!q) return catalog.slice(0, limit);
  const scored: { name: string; score: number }[] = [];
  for (const name of catalog) {
    const n = normalizeName(name);
    let score = -1;
    if (n.startsWith(q)) score = 0;
    else if (n.split(' ').some((w) => w.startsWith(q))) score = 1;
    else if (n.includes(q)) score = 2;
    if (score >= 0) scored.push({ name, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, limit).map((s) => s.name);
}

/** Existing catalog entry matching `name` ignoring case/accents, to avoid creating duplicates. */
export function findExisting(catalog: string[], name: string): string | undefined {
  const k = normalizeName(name);
  return catalog.find((c) => normalizeName(c) === k);
}
