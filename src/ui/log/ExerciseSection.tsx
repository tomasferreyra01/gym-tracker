import { useCallback, useEffect, useState } from 'react';
import type { WorkoutService } from '../../workout/application/workoutService';
import type { DayKey, ExercisePrefs, SetEntry, Side, Unit } from '../../workout/domain/types';
import { convertWeight, roundToStep, weightStep } from '../../workout/domain/units';
import { fmtDate, fmtSet } from '../format';
import { CheckIcon, ChevronRightIcon, SwapIcon } from '../shared/icons';
import { Segmented } from '../shared/Segmented';
import { useAction } from '../shared/useAction';
import { SetForm, type SetDraft } from './SetForm';

interface Props {
  service: WorkoutService;
  date: string;
  dayKey: DayKey;
  exercise: string;
  sets: SetEntry[];
  expanded: boolean;
  onToggle: () => void;
  onSwap: () => void;
  onChanged: () => void;
}

const UNITS = [
  { value: 'kg' as const, label: 'kg' },
  { value: 'lb' as const, label: 'lb' },
];

const FALLBACK: SetDraft = { weight: 0, reps: 10, side: 'both', note: '' };

/** Container for one exercise: owns prefs, previous-session reference and the add/edit drafts. */
export function ExerciseSection({ service, date, dayKey, exercise, sets, expanded, onToggle, onSwap, onChanged }: Props) {
  const [prefs, setPrefs] = useState<ExercisePrefs | null>(null);
  const [prev, setPrev] = useState<{ date: string; sets: SetEntry[] } | undefined>();
  const [draft, setDraft] = useState<SetDraft>(FALLBACK);
  const [editing, setEditing] = useState<{ id: string; draft: SetDraft } | null>(null);
  const { busy, run } = useAction();

  const unit: Unit = prefs?.unit ?? 'kg';
  const unilateral = prefs?.unilateral ?? false;

  useEffect(() => {
    if (!expanded) return;
    let live = true;
    void Promise.all([service.getPrefs(exercise), service.previousSession(exercise, date)]).then(([p, pv]) => {
      if (!live) return;
      setPrefs(p);
      setPrev(pv);
    });
    return () => {
      live = false;
    };
  }, [expanded, service, exercise, date]);

  const nextSide = useCallback((): Side => {
    if (!unilateral) return 'both';
    const l = sets.filter((s) => s.side === 'left').length;
    const r = sets.filter((s) => s.side === 'right').length;
    return l <= r ? 'left' : 'right';
  }, [sets, unilateral]);

  // Prefill the add form from the last set today, else last session, whenever the set count or side changes.
  const sideNow = nextSide();
  const setCount = sets.length;
  useEffect(() => {
    if (!expanded || !prefs) return;
    let live = true;
    void service.suggestNext(date, exercise, sideNow, prefs.unit).then((sug) => {
      if (!live) return;
      setDraft({ ...FALLBACK, ...(sug ? { weight: sug.weight, reps: sug.reps, rir: sug.rir } : {}), side: sideNow });
    });
    return () => {
      live = false;
    };
  }, [expanded, prefs, service, date, exercise, sideNow, setCount]);

  const changePrefs = async (patch: Partial<Pick<ExercisePrefs, 'unit' | 'unilateral'>>) => {
    const saved = await service.savePrefs(exercise, patch);
    setPrefs(saved);
    if (patch.unit && patch.unit !== unit) {
      setDraft((d) => ({ ...d, weight: roundToStep(convertWeight(d.weight, unit, patch.unit!), weightStep(patch.unit!)) }));
    }
  };

  const add = async () => {
    const side = unilateral ? (draft.side === 'both' ? nextSide() : draft.side) : 'both';
    await service.logSet({
      date,
      dayKey,
      exercise,
      side,
      weight: draft.weight,
      unit,
      reps: draft.reps,
      rir: draft.rir,
      note: draft.note.trim() || undefined,
    });
    onChanged();
  };

  const saveEdit = async () => {
    if (!editing) return;
    const d = editing.draft;
    await service.updateSet(editing.id, { weight: d.weight, reps: d.reps, side: d.side, rir: d.rir, note: d.note.trim() });
    setEditing(null);
    onChanged();
  };

  const remove = async () => {
    if (!editing) return;
    await service.deleteSet(editing.id);
    setEditing(null);
    onChanged();
  };

  const summary = sets.map((s) => `${s.weight}×${s.reps}`).join(' · ');

  return (
    <section className={expanded ? 'exercise open' : 'exercise'}>
      <button type="button" className="row exercise-head" aria-expanded={expanded} onClick={onToggle}>
        <span className="exercise-name">{exercise}</span>
        {sets.length > 0 && (
          <span className="exercise-summary" aria-label={`${sets.length} ${sets.length === 1 ? 'set' : 'sets'} logged`}>
            {summary}
          </span>
        )}
        <span className="chevron">
          <ChevronRightIcon size={18} />
        </span>
      </button>

      {expanded && (
        <div className="exercise-body">
          <div className="prefs-row">
            <Segmented small label="Unit" options={UNITS} value={unit} onChange={(u) => run(() => changePrefs({ unit: u }))} />
            <button
              type="button"
              className={unilateral ? 'chip active' : 'chip'}
              aria-pressed={unilateral}
              onClick={() => run(() => changePrefs({ unilateral: !unilateral }))}
            >
              {unilateral && <CheckIcon size={16} />}
              Unilateral
            </button>
            <button type="button" className="chip" onClick={onSwap}>
              <SwapIcon size={16} />
              Swap
            </button>
          </div>

          <p className="prev">
            {prev ? (
              <>
                <span className="prev-label">Last · {fmtDate(prev.date)}</span> {prev.sets.map(fmtSet).join(', ')}
              </>
            ) : (
              'No previous session'
            )}
          </p>

          {sets.length > 0 && (
            <ol className="set-list">
              {sets.map((s) =>
                editing?.id === s.id ? (
                  <li key={s.id} className="editing">
                    <SetForm
                      draft={editing.draft}
                      unit={s.unit}
                      unilateral={unilateral || s.side !== 'both'}
                      submitLabel="Save"
                      onChange={(d) => setEditing({ id: s.id, draft: d })}
                      busy={busy}
                      onSubmit={() => run(saveEdit)}
                      onDelete={() => run(remove)}
                      onCancel={() => setEditing(null)}
                    />
                  </li>
                ) : (
                  <li key={s.id}>
                    <button
                      type="button"
                      className="set-row"
                      onClick={() => setEditing({ id: s.id, draft: { weight: s.weight, reps: s.reps, side: s.side, rir: s.rir, note: s.note ?? '' } })}
                    >
                      <span className="set-no">{s.side === 'both' ? s.setNumber : `${s.side === 'left' ? 'L' : 'R'}${s.setNumber}`}</span>
                      <span className="set-main">{fmtSet({ ...s, side: 'both' })}</span>
                      <span className="set-meta">
                        {s.rir !== undefined ? `RIR ${s.rir}` : ''} {s.note ?? ''}
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ol>
          )}

          {!editing && (
            <SetForm
              draft={draft}
              unit={unit}
              unilateral={unilateral}
              submitLabel={`Add set ${sets.length + 1}`}
              busy={busy}
              onChange={setDraft}
              onSubmit={() => run(add)}
            />
          )}
        </div>
      )}
    </section>
  );
}
