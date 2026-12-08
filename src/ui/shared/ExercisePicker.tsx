import { useMemo, useState } from 'react';
import { findExisting, resolveTyped, searchCatalog } from '../../workout/domain/catalog';
import { Sheet } from './Sheet';

interface Props {
  title: string;
  /** names to offer, the most relevant first (shown in this order until something is typed) */
  catalog: string[];
  /** false where only existing exercises make sense (choosing what to chart) */
  allowCreate?: boolean;
  onPick: (name: string) => void;
  onClose: () => void;
}

const UNFILTERED = 60;
const MATCHES = 8;

/** Bottom sheet with autocomplete over the catalog; picking an existing spelling avoids duplicates. */
export function ExercisePicker({ title, catalog, allowCreate = true, onPick, onClose }: Props) {
  const [query, setQuery] = useState('');
  const trimmed = query.trim();
  const results = useMemo(() => searchCatalog(catalog, query, query.trim() ? MATCHES : UNFILTERED), [catalog, query]);
  const exact = trimmed ? findExisting(catalog, trimmed) : undefined;

  return (
    <Sheet title={title} onClose={onClose}>
      <input
        className="text-input"
        autoFocus
        placeholder={allowCreate ? 'Buscá o escribí un ejercicio nuevo' : 'Buscar'}
        value={query}
        maxLength={100}
        autoCapitalize="sentences"
        enterKeyHint="done"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          const choice = resolveTyped(catalog, query, allowCreate);
          if (choice) onPick(choice);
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
        {allowCreate && trimmed && !exact && (
          <li>
            <button type="button" className="create" onClick={() => onPick(trimmed)}>
              Crear "{trimmed}"
            </button>
          </li>
        )}
        {!allowCreate && results.length === 0 && <li className="empty">Ningún ejercicio coincide.</li>}
      </ul>
    </Sheet>
  );
}
