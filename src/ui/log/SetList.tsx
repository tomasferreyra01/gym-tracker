import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { groupSets, isDrop, MAX_DROPS, setLabels, type SetGroup } from '../../workout/domain/sets';
import type { SetEntry, Unit } from '../../workout/domain/types';
import { fmtDrop, fmtSet } from '../format';
import { useServices } from '../services';
import { PlusIcon } from '../shared/icons';
import { animateOnce, SPRING, token } from '../shared/motion';
import { useAction } from '../shared/useAction';
import { useConfirm } from '../shared/useConfirm';
import { SetForm, type SetDraft } from './SetForm';

interface Props {
  /** the live sets of one exercise on one day, drops included */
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
  /** show "+ Drop" on every row (the session being logged); without it a drop is added from the edit form */
  quickDrop?: boolean;
  /** a drop segment was just logged */
  onDropLogged?: (drop: SetEntry) => void;
}

interface Editing {
  /** `edit`: the segment being changed. `drop`: the segment the new drop comes after. */
  id: string;
  /** main segment of the set the form belongs to */
  groupId: string;
  mode: 'edit' | 'drop';
  draft: SetDraft;
  unit: Unit;
}

const draftOf = (s: SetEntry): SetDraft => ({ weight: s.weight, reps: s.reps, side: s.side, rir: s.rir, note: s.note ?? '' });

/**
 * Logged sets of one exercise; tapping a set (or one of its drops) turns its row into the edit
 * form. A set and its drops share one row. Used by Log and History.
 */
export function SetList({ sets, unilateral = false, onChanged, onEditing, freshId, prIds, quickDrop = false, onDropLogged }: Props) {
  const { workout } = useServices();
  const { busy, run } = useAction();
  const [editing, setEditingState] = useState<Editing | null>(null);
  const groups = useMemo(() => groupSets(sets), [sets]);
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
    confirmDelete.cancel(); // an armed delete must not outlive the form it belongs to
    onEditing?.(next !== null);
  };

  const edit = (g: SetGroup, s: SetEntry) => setEditing({ id: s.id, groupId: g.main.id, mode: 'edit', unit: s.unit, draft: draftOf(s) });

  /** Opens the form for a new drop after the last segment of the set: about 20% lighter, same reps. */
  const startDrop = (g: SetGroup) => {
    const last = g.drops[g.drops.length - 1] ?? g.main;
    setEditing({ id: last.id, groupId: g.main.id, mode: 'drop', unit: last.unit, draft: { ...workout.suggestDrop(last), side: last.side, note: '' } });
  };

  const save = async () => {
    if (!editing) return;
    const { draft, unit } = editing;
    if (editing.mode === 'drop') {
      const drop = await workout.logDrop(editing.id, { weight: draft.weight, unit, reps: draft.reps, rir: draft.rir, note: draft.note.trim() || undefined });
      if (!drop) throw new Error('No se pudo agregar el drop: su serie ya no existe o ya tiene la cantidad máxima de drops');
      onDropLogged?.(drop);
    } else {
      await workout.updateSet(editing.id, { weight: draft.weight, unit, reps: draft.reps, side: draft.side, rir: draft.rir, note: draft.note.trim() });
    }
    setEditing(null);
    onChanged();
  };

  const remove = async () => {
    if (!editing) return;
    await workout.deleteSet(editing.id);
    setEditing(null);
    onChanged();
  };

  const confirmDelete = useConfirm(() => run(remove));

  if (groups.length === 0) return null;
  return (
    <ol ref={list} className="set-list">
      {groups.map((g) => {
        const { main, drops } = g;
        const label = labels.get(main.id);
        const mine = editing?.groupId === main.id ? editing : null;
        const canDrop = drops.length < MAX_DROPS && !isDrop(main);
        if (mine?.mode === 'edit') {
          const target = [main, ...drops].find((s) => s.id === mine.id) ?? main;
          const dropNo = drops.indexOf(target) + 1;
          return (
            <li key={main.id} className="editing">
              {drops.length > 0 && <p className="form-caption">{dropNo > 0 ? `Serie ${label} · drop ${dropNo}` : `Serie ${label} · primera parte`}</p>}
              <SetForm
                draft={mine.draft}
                unit={mine.unit}
                // A drop stays on the side of its set.
                unilateral={dropNo === 0 && (unilateral || main.side !== 'both')}
                submitLabel="Guardar"
                busy={busy}
                onChange={(draft) => setEditing({ ...mine, draft })}
                // Relabels the number as typed: this is for a set logged under the wrong unit.
                onUnitChange={(unit) => setEditing({ ...mine, unit })}
                onSubmit={() => run(save)}
                onDelete={confirmDelete.trigger}
                deleteArmed={confirmDelete.armed}
                onCancel={() => setEditing(null)}
                onDrop={canDrop ? () => startDrop(g) : undefined}
              />
            </li>
          );
        }
        return (
          <li key={main.id} data-set={main.id} className={`${prIds?.has(main.id) ? 'pr' : ''}${mine ? ' adding' : ''}` || undefined}>
            <div className="set-row">
              <span className="set-no">{label}</span>
              <span className="set-chain">
                <button type="button" className="set-seg set-main" aria-label={`Editar serie ${label}: ${fmtSet({ ...main, side: 'both' })}`} onClick={() => edit(g, main)}>
                  {fmtSet({ ...main, side: 'both' })}
                </button>
                {drops.map((d, i) => (
                  <Fragment key={d.id}>
                    <span className="set-arrow" aria-hidden="true">
                      →
                    </span>
                    <button type="button" className="set-seg set-drop" aria-label={`Editar drop ${i + 1} de la serie ${label}: ${fmtSet({ ...d, side: 'both' })}`} onClick={() => edit(g, d)}>
                      {fmtDrop(d, drops[i - 1] ?? main)}
                    </button>
                  </Fragment>
                ))}
                {drops.length > 0 && <span className="drop-tag">Drop</span>}
              </span>
              <span className="set-meta">
                {main.rir !== undefined ? `RIR ${main.rir}` : ''} {main.note ?? ''}
              </span>
              {prIds?.has(main.id) && (
                <span className="pr-badge" title="Récord personal">
                  PR
                </span>
              )}
              {quickDrop && canDrop && !mine && (
                <button type="button" className="drop-add" aria-label={`Agregar un drop a la serie ${label}`} onClick={() => startDrop(g)}>
                  <PlusIcon size={14} />
                  Drop
                </button>
              )}
            </div>
            {mine?.mode === 'drop' && (
              <div className="drop-form">
                <p className="form-caption">
                  Drop {drops.length + 1} de la serie {label}
                </p>
                <SetForm draft={mine.draft} unit={mine.unit} unilateral={false} submitLabel="Agregar drop" busy={busy} onChange={(draft) => setEditing({ ...mine, draft })} onSubmit={() => run(save)} onCancel={() => setEditing(null)} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
