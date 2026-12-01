import { describe, expect, it } from 'vitest';
import { buildCatalog, findExisting, rankCatalog, resolveTyped, searchCatalog } from './catalog';
import { DEFAULT_TEMPLATES } from './defaults';
import { makeSet } from './testUtils';

describe('catalog', () => {
  it('merges templates and logged sets without duplicates', () => {
    const cat = buildCatalog(DEFAULT_TEMPLATES, [makeSet({ exercise: 'jalon unilateral' }), makeSet({ exercise: 'Nuevo' })]);
    expect(cat).toContain('Jalón unilateral');
    expect(cat).not.toContain('jalon unilateral');
    expect(cat).toContain('Nuevo');
    expect(cat.filter((n) => n === 'Abs')).toHaveLength(1);
  });
  it('searches accent-insensitively, ranking prefix before substring', () => {
    const cat = ['Remo T', 'Jalón unilateral', 'Jalón agarre neutro', 'Press de jalón'];
    expect(searchCatalog(cat, 'jalon')).toEqual(['Jalón agarre neutro', 'Jalón unilateral', 'Press de jalón']);
    expect(searchCatalog(cat, 'uni')).toEqual(['Jalón unilateral']);
    expect(searchCatalog(cat, 'zzz')).toEqual([]);
    expect(searchCatalog(cat, '', 2)).toHaveLength(2);
  });
  it('findExisting resolves drifted spellings to the canonical one', () => {
    expect(findExisting(['Jalón unilateral'], 'jalon  Unilateral ')).toBe('Jalón unilateral');
    expect(findExisting(['Abs'], 'Remo')).toBeUndefined();
  });
  it('ranks the exercises with the most sets first and leaves the rest in order', () => {
    const sets = [makeSet({ exercise: 'remo t' }), makeSet({ exercise: 'Remo T' }), makeSet({ exercise: 'Abs' }), makeSet({ exercise: 'Prensa', deleted: true })];
    expect(rankCatalog(['Prensa', 'Abs', 'Curl', 'Remo T'], sets)).toEqual(['Remo T', 'Abs', 'Prensa', 'Curl']);
  });
  it('Return picks the typed name, not the first partial match', () => {
    const cat = ['Press plano', 'Press inclinado'];
    expect(resolveTyped(cat, 'Press', true)).toBe('Press'); // used to pick "Press inclinado"
    expect(resolveTyped(cat, ' press PLANO ', true)).toBe('Press plano');
    expect(resolveTyped(cat, 'Press', false)).toBe('Press inclinado');
    expect(resolveTyped(cat, 'zzz', false)).toBeUndefined();
    expect(resolveTyped(cat, '  ', true)).toBeUndefined();
  });
});
