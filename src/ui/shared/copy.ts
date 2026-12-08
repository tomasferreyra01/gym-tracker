/** Spanish plural for a count: `plural(1, 'serie', 'series')` is "serie", every other count is "series". */
export const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** "1 serie" / "3 series" */
export const countOf = (n: number, one: string, many: string): string => `${n} ${plural(n, one, many)}`;
