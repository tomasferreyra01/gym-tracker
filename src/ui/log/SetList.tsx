import { useEffect, useMemo, useRef, useState } from 'react';
import { setLabels } from '../../workout/domain/sets';
import type { SetEntry, Unit } from '../../workout/domain/types';
import { fmtSet } from '../format';
import { useServices } from '../services';
import { animateOnce, SPRING, token } from '../shared/motion';
import { useAction } from '../shared/useAction';
import { SetForm, type SetDraft } from './SetForm';

interface Props {
  /** the live sets of one exercise on one day */
  sets: SetEntry[];
  /** offer the side control even when editing a set logged without a side */
  unilateral?: boolean;
  /** a set was saved or deleted */
  onChanged: () => void;
  /** the edit form opened or closed */
  onEditing?: (editing: boolean) => void;
  /** set logged a moment ago: its row enters with a flash */
  freshId?: string;
  /** sets that were a personal record when logged */
  prIds?: ReadonlySet<string>;
}

interface Editing {
  id: string;
  draft: SetDraft;
  unit: Unit;
}

/** Logged sets of one exercise; tapping one turns its row into the edit form. Used by Log and History. */
export function SetList({ sets, unilateral = false, onChanged, onEditing, freshId, prIds }: Props) {
  const { workout } = useServices();
  const { busy, run } = useAction();
  const [editing, setEditingState] = useState<Editing | null>(null);
  const labels = useMemo(() => setLabels(sets), [sets]);
  const list = useRef<HTMLOListElement>(null);
  const flashed = useRef<string>();

  // The set just logged slides in on an accent flash that fades; a record also pulses once.
  const freshShown = freshId !== undefined && sets.some((s) => s.id === freshId);
  const freshIsRecord = freshId !== undefined && (prIds?.has(freshId) ?? false);
  useEffect(() => {
    if (!freshShown || flashed.current === freshId) return;
    flashed.current = freshId;
    const row = [...(list.current?.children ?? [])].find((li) => (li as HTMLElement).dataset.set === freshId);
    if (!row) return;
    const accent = token(row, '--accent-2-soft');
    animateOnce(
      row,
      [
        { opacity: 0, transform: 'translateY(-8px)', backgroundColor: accent },
        { opacity: 1, transform: 'none', backgroundColor: accent, offset: 0.3 },
        { opacity: 1, transform: 'none', backgroundColor: 'transparent' },
      ],
      { duration: 900, easing: 'ease-out' },
    );
    if (freshIsRecord) {
      animateOnce(row.querySelector('.set-main'), [{ transform: 'scale(1)' }, { transform: 'scale(1.1)' }, { transform: 'scale(1)' }], { duration: 420, delay: 200, easing: SPRING });
    }
  }, [freshShown, freshId, freshIsRecord]);

  const setEditing = (next: Editing | null) => {
    setEditingState(next);
    onEditing?.(next !== null);
  };

  const save = async () => {
    if (!editing) return;
    const { draft, unit } = editing;
    await workout.updateSet(editing.id, { weight: draft.weight, unit, reps: draft.reps, side: draft.side, rir: draft.rir, note: draft.note.trim() });
    setEditing(null);
    onChanged();
  };

  const remove = async () => {
    if (!editing) return;
    await workout.deleteSet(editing.id);
    setEditing(null);
    onChanged();
  };

  if (sets.length === 0) return null;
  return (
    <ol ref={list} className="set-list">
      {sets.map((s) =>
        editing?.id === s.id ? (
          <li key={s.id} className="editing">
            <SetForm
              draft={editing.draft}
              unit={editing.unit}
              unilateral={unilateral || s.side !== 'both'}
              submitLabel="Save"
              busy={busy}
              onChange={(draft) => setEditing({ ...editing, draft })}
              // Relabels the number as typed: this is for a set logged under the wrong unit.
              onUnitChange={(unit) => setEditing({ ...editing, unit })}
              onSubmit={() => run(save)}
              onDelete={() => run(remove)}
              onCancel={() => setEditing(null)}
            />
          </li>
        ) : (
          <li key={s.id} data-set={s.id} className={prIds?.has(s.id) ? 'pr' : undefined}>
            <button
              type="button"
              className="set-row"
              onClick={() => setEditing({ id: s.id, unit: s.unit, draft: { weight: s.weight, reps: s.reps, side: s.side, rir: s.rir, note: s.note ?? '' } })}
            >
              <span className="set-no">{labels.get(s.id)}</span>
              <span className="set-main">{fmtSet({ ...s, side: 'both' })}</span>
              <span className="set-meta">
                {s.rir !== undefined ? `RIR ${s.rir}` : ''} {s.note ?? ''}
              </span>
              {prIds?.has(s.id) && (
                <span className="pr-badge" title="Personal record">
                  PR
                </span>
              )}
            </button>
          </li>
        ),
      )}
    </ol>
  );
}
