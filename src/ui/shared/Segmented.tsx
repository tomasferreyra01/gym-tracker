interface Props<T extends string | number> {
  options: { value: T; label: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
  label: string;
  small?: boolean;
}

export function Segmented<T extends string | number>({ options, value, onChange, label, small }: Props<T>) {
  return (
    <div className={small ? 'segmented small' : 'segmented'} role="group" aria-label={label}>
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
