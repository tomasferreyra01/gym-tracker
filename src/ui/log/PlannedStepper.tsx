import { MAX_PLANNED_SETS, MIN_PLANNED_SETS } from '../../workout/domain/templates';
import { MinusIcon, PlusIcon } from '../shared/icons';

interface Props {
  /** sets planned for today */
  value: number;
  /** sets already done: the plan cannot go below them */
  done: number;
  busy?: boolean;
  onChange: (value: number) => void;
}

/** Compact − N + for the number of sets to do today (1 to 10). Presentational. */
export function PlannedStepper({ value, done, busy = false, onChange }: Props) {
  const min = Math.max(MIN_PLANNED_SETS, done);
  return (
    <span className="count-stepper" role="group" aria-label="Series de hoy">
      <button type="button" aria-label="Una serie menos" disabled={busy || value <= min} onClick={() => onChange(value - 1)}>
        <MinusIcon size={16} />
      </button>
      <span className="count-value" aria-live="polite" aria-label={`${value} series hoy`}>
        {value}
      </span>
      <button type="button" aria-label="Una serie más" disabled={busy || value >= MAX_PLANNED_SETS} onClick={() => onChange(value + 1)}>
        <PlusIcon size={16} />
      </button>
    </span>
  );
}
