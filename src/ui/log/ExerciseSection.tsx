import { useEffect, useRef, useState } from 'react';
import type { WorkoutService } from '../../workout/application/workoutService';
import { compareSets, type ExerciseCard } from '../../workout/domain/dashboard';
import { nextSetLabel } from '../../workout/domain/sets';
import type { ExercisePrefs, RoutineId, SetEntry, Side, Unit } from '../../workout/domain/types';
import { convertRounded } from '../../workout/domain/units';
import { fmtDate, fmtNum, fmtSet } from '../format';
import { CheckIcon, ChevronRightIcon, SwapIcon } from '../shared/icons';
import { restTimer } from '../rest/restTimer';
import { ProgressRing } from '../shared/ProgressRing';
import { Segmented } from '../shared/Segmented';
import { Sparkline } from '../shared/Sparkline';
import { TrendGlyph } from '../shared/TrendGlyph';
import { useAction } from '../shared/useAction';
import { useLinger } from '../shared/useLinger';
import { SetForm, UNITS, type SetDraft } from './SetForm';
import { SetList } from './SetList';

interface Props {
  service: WorkoutService;
  date: string;
  routineId: RoutineId;
  exercise: string;
  sets: SetEntry[];
  expanded: boolean;
  /** scroll this exercise into view when it opens (it was just added or swapped in) */
  reveal?: boolean;
  /** sets that were a personal record when logged */
  prIds?: ReadonlySet<string>;
  /** plan, sparkline and trend of this exercise; missing until the dashboard has loaded */
  card?: ExerciseCard;
  onToggle: () => void;
  onSwap: () => void;
  onChanged: () => void;
}

const SPARK_LABEL = { e1rm: 'Estimated 1RM', weight: 'Top weight', reps: 'Most reps' } as const;

/** Matches the collapse transition in styles.css. */
const COLLAPSE_MS = 320;

const FALLBACK: SetDraft = { weight: 0, reps: 10, side: 'both', note: '' };

/** The side with fewer sets goes next, left first. */
function nextSide(sets: SetEntry[], unilateral: boolean): Side {
  if (!unilateral) return 'both';
  const count = (side: Side) => sets.filter((s) => s.side === side).length;
  return count('left') <= count('right') ? 'left' : 'right';
}

/** Container for one exercise: owns prefs, previous-session reference and the add draft. */
export function ExerciseSection({ service, date, routineId, exercise, sets, expanded, reveal = false, prIds, card, onToggle, onSwap, onChanged }: Props) {
  const [prefs, setPrefs] = useState<ExercisePrefs | null>(null);
  const [prev, setPrev] = useState<{ date: string; sets: SetEntry[] } | undefined>();
  const [draft, setDraft] = useState<SetDraft>(FALLBACK);
  const [editing, setEditing] = useState(false);
  const [freshId, setFreshId] = useState<string | undefined>();
  // The body stays mounted while it collapses, so closing animates like opening.
  const rendered = useLinger(expanded, COLLAPSE_MS);
  const { busy, run } = useAction();
  const root = useRef<HTMLElement>(null);
  /** The user changed the numbers of the next set: nothing but logging it may replace them. */
  const adjusted = useRef(false);

  const unit: Unit = prefs?.unit ?? 'kg';
  const unilateral = prefs?.unilateral ?? false;
  const loaded = prefs !== null;
  const unitNow = useRef(unit);
  unitNow.current = unit;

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

  useEffect(() => {
    if (expanded && reveal) root.current?.scrollIntoView({ block: 'nearest' });
    if (!expanded) setFreshId(undefined); // reopening must not replay the entrance of an old set
  }, [expanded, reveal]);

  // Prefill the next set when the exercise opens, a set is logged or removed, or the side to log
  // changes. Switching unit or unilateral is not a reason to throw away numbers already adjusted:
  // the unit is read when the suggestion is made, and adjusted numbers only follow the side.
  const sideNow = nextSide(sets, unilateral);
  const setCount = sets.length;
  useEffect(() => {
    if (!expanded || !loaded) return;
    if (adjusted.current) {
      setDraft((d) => ({ ...d, side: sideNow }));
      return;
    }
    let live = true;
    void service.suggestNext(date, exercise, sideNow, unitNow.current).then((sug) => {
      if (live && !adjusted.current) setDraft({ ...FALLBACK, ...sug, side: sideNow });
    });
    return () => {
      live = false;
    };
  }, [expanded, loaded, service, date, exercise, sideNow, setCount]);

  const changePrefs = async (patch: Partial<Pick<ExercisePrefs, 'unit' | 'unilateral'>>) => {
    const saved = await service.savePrefs(exercise, patch);
    setPrefs(saved);
    if (patch.unit && patch.unit !== unit) setDraft((d) => ({ ...d, weight: convertRounded(d.weight, unit, patch.unit!) }));
  };

  const addSide: Side = !unilateral ? 'both' : draft.side === 'both' ? sideNow : draft.side;

  const add = async () => {
    const logged = await service.logSet({
      date,
      routineId,
      exercise,
      side: addSide,
      weight: draft.weight,
      unit,
      reps: draft.reps,
      rir: draft.rir,
      note: draft.note.trim() || undefined,
    });
    adjusted.current = false; // the next set starts from a fresh suggestion
    setFreshId(logged.id);
    restTimer.start(logged.createdAt); // the rest starts (or restarts) with every logged set
    onChanged();
  };

  const summary = sets.map((s) => `${fmtNum(s.weight)}×${s.reps}`).join(' · ');
  const planned = card?.planned;
  const complete = card?.complete ?? false;
  const comparison = prev ? compareSets(sets, prev.sets) : [];
  const sparkLabel = card ? `${SPARK_LABEL[card.spark.metric]}, last ${card.spark.values.length} sessions` : '';

  return (
    <section ref={root} className={`exercise${expanded ? ' open' : ''}${complete ? ' done' : ''}`}>
      <button type="button" className="exercise-head" aria-expanded={expanded} onClick={onToggle}>
        <span className="exercise-status">
          {complete ? (
            <span className="done-mark" role="img" aria-label="Done">
              <CheckIcon size={15} />
            </span>
          ) : (
            <ProgressRing progress={planned ? sets.length / planned : 0} size={26} stroke={3} />
          )}
        </span>
        <span className="exercise-text">
          <span className="exercise-name">{exercise}</span>
          <span className="exercise-summary">
            <span className="exercise-count" aria-label={`${sets.length} of ${planned ?? '?'} sets logged`}>
              {sets.length}/{planned ?? '–'}
            </span>
            {summary && <span className="exercise-sets">{summary}</span>}
            {card !== undefined && card.prCount > 0 && (
              <span className="pr-badge" title="Personal record today">
                PR
              </span>
            )}
          </span>
        </span>
        {card && <Sparkline values={card.spark.values} label={sparkLabel} />}
        {card?.trend && <TrendGlyph trend={card.trend} />}
        <span className="chevron">
          <ChevronRightIcon size={18} />
        </span>
      </button>

      <div className="collapse" aria-hidden={!expanded}>
        {rendered && (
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

            {prev ? (
              <table className="compare">
                <thead>
                  <tr>
                    <th scope="col" aria-label="Set" />
                    <th scope="col">Last · {fmtDate(prev.date)}</th>
                    <th scope="col">Today</th>
                    <th scope="col" aria-label="Change" />
                  </tr>
                </thead>
                <tbody>
                  {comparison.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      <td>{row.previous ? fmtSet({ ...row.previous, side: 'both' }) : '–'}</td>
                      <td className={row.today ? 'now' : undefined}>{row.today ? fmtSet({ ...row.today, side: 'both' }) : '–'}</td>
                      <td>{row.trend && <TrendGlyph trend={row.trend} size={14} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="prev">No previous session</p>
            )}

            <SetList sets={sets} unilateral={unilateral} freshId={freshId} prIds={prIds} onChanged={onChanged} onEditing={setEditing} />

            {!editing && (
              <SetForm
                draft={draft}
                unit={unit}
                unilateral={unilateral}
                submitLabel={`Add set ${nextSetLabel(sets, addSide)}`}
                busy={busy}
                onChange={(d) => {
                  adjusted.current = true;
                  setDraft(d);
                }}
                onSubmit={() => run(add)}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
