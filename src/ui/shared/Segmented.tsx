import type { CSSProperties } from 'react';

interface Props<T extends string | number> {
  options: { value: T; label: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
  label: string;
  small?: boolean;
}

/** Segmented control; the selected option sits on a thumb that slides between positions. */
export function Segmented<T extends string | number>({ options, value, onChange, label, small }: Props<T>) {
  const index = options.findIndex((o) => o.value === value);
  const position = { '--n': options.length, '--i': Math.max(index, 0) } as CSSProperties;
  return (
    <div className={small ? 'segmented small' : 'segmented'} role="group" aria-label={label} style={position}>
      {index >= 0 && <span className="seg-thumb" aria-hidden="true" />}
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={o.value === value ? 'seg active' : 'seg'}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
