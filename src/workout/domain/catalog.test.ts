import { describe, expect, it } from 'vitest';
import { buildCatalog, findExisting, searchCatalog } from './catalog';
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
});
