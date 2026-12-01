import { useState } from 'react';
import { fmtNum, parseNum } from '../format';
import { MinusIcon, PlusIcon } from './icons';

interface Props {
  label: string;
  value: number;
  step: number;
  /** brings any number into the allowed range (see domain/limits) */
  limit: (value: number) => number;
  /** whole numbers only: the keyboard has no decimal key */
  integer?: boolean;
  unit?: string;
  onChange: (value: number) => void;
}

/** Round −/+ buttons around a large value; tapping the value switches to a numeric-keyboard text input. */
export function Stepper({ label, value, step, limit, integer = false, unit, onChange }: Props) {
  const [text, setText] = useState<string | null>(null);

  const commit = () => {
    const n = text === null ? undefined : parseNum(text);
    if (n !== undefined) onChange(limit(n));
    setText(null);
  };

  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="step-btn" aria-label={`${label} minus`} disabled={limit(value - step) === value} onClick={() => onChange(limit(value - step))}>
        <MinusIcon />
      </button>
      {text === null ? (
        <button type="button" className="step-value" aria-label={`Edit ${label}`} onClick={() => setText(fmtNum(value))}>
          <span className="step-num">{fmtNum(value)}</span>
          <span className="step-unit">{unit ?? label.toLowerCase()}</span>
        </button>
      ) : (
        <input
          className="step-input"
          autoFocus
          inputMode={integer ? 'numeric' : 'decimal'}
          aria-label={label}
          value={text}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      )}
      <button type="button" className="step-btn" aria-label={`${label} plus`} disabled={limit(value + step) === value} onClick={() => onChange(limit(value + step))}>
        <PlusIcon />
      </button>
    </div>
  );
}
