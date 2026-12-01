import { useEffect, useMemo, useState } from 'react';
import { findExisting, searchCatalog } from '../../workout/domain/catalog';

interface Props {
  title: string;
  catalog: string[];
  onPick: (name: string) => void;
  onClose: () => void;
}

/** Bottom sheet with autocomplete over the catalog; picking an existing spelling avoids duplicates. */
export function ExercisePicker({ title, catalog, onPick, onClose }: Props) {
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchCatalog(catalog, query), [catalog, query]);
  const trimmed = query.trim();
  const exact = trimmed ? findExisting(catalog, trimmed) : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
        <input
          className="text-input"
          autoFocus
          placeholder="Search or type a new exercise"
          value={query}
          autoCapitalize="sentences"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && trimmed) onPick(exact ?? results[0] ?? trimmed);
          }}
        />
        <ul className="pick-list">
          {results.map((name) => (
            <li key={name}>
              <button type="button" onClick={() => onPick(name)}>
                {name}
              </button>
            </li>
          ))}
          {trimmed && !exact && (
            <li>
              <button type="button" className="create" onClick={() => onPick(trimmed)}>
                Create "{trimmed}"
              </button>
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
