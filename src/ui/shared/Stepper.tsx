import { useState } from 'react';
import { fmtNum, parseNum } from '../format';

interface Props {
  label: string;
  value: number;
  step: number;
  min?: number;
  unit?: string;
  onChange: (value: number) => void;
}

const clamp = (v: number, min: number) => Math.max(min, Math.round(v * 1000) / 1000);

/** Big +/- buttons; tapping the value switches to a numeric-keyboard text input. */
export function Stepper({ label, value, step, min = 0, unit, onChange }: Props) {
  const [text, setText] = useState<string | null>(null);

  const commit = () => {
    const n = text === null ? undefined : parseNum(text);
    if (n !== undefined) onChange(clamp(n, min));
    setText(null);
  };

  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <div className="stepper-row">
        <button type="button" className="step-btn" aria-label={`${label} minus`} onClick={() => onChange(clamp(value - step, min))}>
          −
        </button>
        {text === null ? (
          <button type="button" className="step-value" aria-label={`Edit ${label}`} onClick={() => setText(fmtNum(value))}>
            {fmtNum(value)}
            {unit && <small>{unit}</small>}
          </button>
        ) : (
          <input
            className="step-input"
            autoFocus
            inputMode="decimal"
            value={text}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        )}
        <button type="button" className="step-btn" aria-label={`${label} plus`} onClick={() => onChange(clamp(value + step, min))}>
          +
        </button>
      </div>
    </div>
  );
}
