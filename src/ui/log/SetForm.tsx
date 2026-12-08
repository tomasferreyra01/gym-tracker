import { useState } from 'react';
import { clampReps, clampWeight } from '../../workout/domain/limits';
import { weightStep } from '../../workout/domain/units';
import type { Side, Unit } from '../../workout/domain/types';
import { PlusIcon } from '../shared/icons';
import { Segmented } from '../shared/Segmented';
import { Stepper } from '../shared/Stepper';

export interface SetDraft {
  weight: number;
  reps: number;
  side: Side;
  rir?: number;
  note: string;
}

interface Props {
  draft: SetDraft;
  unit: Unit;
  unilateral: boolean;
  submitLabel: string;
  /** a save/delete is in flight: the actions are disabled so a second tap cannot repeat it */
  busy?: boolean;
  onChange: (draft: SetDraft) => void;
  /** given when the unit belongs to this set (editing) rather than to the exercise: shows a kg/lb control */
  onUnitChange?: (unit: Unit) => void;
  onSubmit: () => void;
  onDelete?: () => void;
  /** the delete is waiting for a second tap */
  deleteArmed?: boolean;
  onCancel?: () => void;
  /** given when a drop can be added to the set being edited */
  onDrop?: () => void;
}

const SIDES = [
  { value: 'left' as const, label: 'Izquierda' },
  { value: 'right' as const, label: 'Derecha' },
];
export const UNITS = [
  { value: 'kg' as const, label: 'kg' },
  { value: 'lb' as const, label: 'lb' },
];
const RIRS = [{ value: -1, label: '–' }, ...[0, 1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))];

/** Presentational form shared by "add set" and "edit set". */
export function SetForm({ draft, unit, unilateral, submitLabel, busy = false, onChange, onUnitChange, onSubmit, onDelete, deleteArmed = false, onCancel, onDrop }: Props) {
  const [more, setMore] = useState(draft.rir !== undefined || draft.note !== '');
  const patch = (p: Partial<SetDraft>) => onChange({ ...draft, ...p });

  return (
    <div className="set-form">
      {(unilateral || onUnitChange) && (
        <div className="form-toggles">
          {unilateral && <Segmented label="Lado" options={SIDES} value={draft.side === 'both' ? undefined : draft.side} onChange={(side) => patch({ side })} />}
          {onUnitChange && <Segmented label="Unidad" options={UNITS} value={unit} onChange={onUnitChange} />}
        </div>
      )}
      <div className="steppers">
        <Stepper label="Peso" value={draft.weight} step={weightStep(unit)} limit={clampWeight} unit={unit} onChange={(weight) => patch({ weight })} />
        <Stepper label="Reps" value={draft.reps} step={1} limit={clampReps} integer onChange={(reps) => patch({ reps })} />
      </div>
      {onDrop && (
        <button type="button" className="ghost" disabled={busy} onClick={onDrop}>
          <PlusIcon size={18} />
          Drop
        </button>
      )}
      {more ? (
        <div className="more">
          <Segmented small label="RIR" options={RIRS} value={draft.rir ?? -1} onChange={(v) => patch({ rir: v < 0 ? undefined : v })} />
          <input className="text-input" placeholder="Nota" maxLength={500} value={draft.note} onChange={(e) => patch({ note: e.target.value })} />
        </div>
      ) : (
        <button type="button" className="ghost" onClick={() => setMore(true)}>
          <PlusIcon size={18} />
          RIR / nota
        </button>
      )}
      <div className="form-actions">
        {onDelete && (
          <button type="button" className="danger" aria-live="polite" disabled={busy} onClick={onDelete}>
            {deleteArmed ? 'Tocá de nuevo para borrar' : 'Borrar'}
          </button>
        )}
        {onCancel && (
          <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button type="button" className="primary" disabled={busy} onClick={onSubmit}>
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
