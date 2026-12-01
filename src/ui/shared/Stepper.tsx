import { useState } from 'react';
import { fmtNum, parseNum } from '../format';
import { MinusIcon, PlusIcon } from './icons';

interface Props {
  label: string;
  value: number;
  step: number;
  min?: number;
  unit?: string;
  onChange: (value: number) => void;
}

const clamp = (v: number, min: number) => Math.max(min, Math.round(v * 1000) / 1000);

/** Round −/+ buttons around a large value; tapping the value switches to a numeric-keyboard text input. */
export function Stepper({ label, value, step, min = 0, unit, onChange }: Props) {
  const [text, setText] = useState<string | null>(null);

  const commit = () => {
    const n = text === null ? undefined : parseNum(text);
    if (n !== undefined) onChange(clamp(n, min));
    setText(null);
  };

  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="step-btn" aria-label={`${label} minus`} onClick={() => onChange(clamp(value - step, min))}>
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
          inputMode="decimal"
          aria-label={label}
          value={text}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      )}
      <button type="button" className="step-btn" aria-label={`${label} plus`} onClick={() => onChange(clamp(value + step, min))}>
        <PlusIcon />
      </button>
    </div>
  );
}
