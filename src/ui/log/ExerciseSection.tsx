import { useEffect, useRef, useState } from 'react';
import type { WorkoutService } from '../../workout/application/workoutService';
import { compareSets, type ExerciseCard } from '../../workout/domain/dashboard';
import { groupSets, mainSets, nextSetLabel } from '../../workout/domain/sets';
import type { ExercisePrefs, RoutineId, SetEntry, Side, Unit } from '../../workout/domain/types';
import { convertRounded } from '../../workout/domain/units';
import { fmtDate, fmtNum, fmtSetChain } from '../format';
import { CheckIcon, ChevronRightIcon, SwapIcon } from '../shared/icons';
import { restTimer } from '../rest/restTimer';
import { ProgressRing } from '../shared/ProgressRing';
import { Segmented } from '../shared/Segmented';
import { Sparkline } from '../shared/Sparkline';
import { TrendGlyph } from '../shared/TrendGlyph';
import { useAction } from '../shared/useAction';
import { useLinger } from '../shared/useLinger';
import { PlannedStepper } from './PlannedStepper';
import { SetForm, UNITS, type SetDraft } from './SetForm';
import { SetList } from './SetList';

interface Props {
  service: WorkoutService;
  date: string;
  routineId: RoutineId;
  exercise: string;
  /** today's live sets of this exercise, drops included */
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

const SPARK_LABEL = { e1rm: '1RM estimado', weight: 'Peso máximo', reps: 'Más repeticiones' } as const;

/** Matches the collapse transition in styles.css. */
const COLLAPSE_MS = 320;

const FALLBACK: SetDraft = { weight: 0, reps: 10, side: 'both', note: '' };

/** The side with fewer sets goes next, left first. */
function nextSide(sets: SetEntry[], unilateral: boolean): Side {
  if (!unilateral) return 'both';
  const count = (side: Side) => mainSets(sets).filter((s) => s.side === side).length;
  return count('left') <= count('right') ? 'left' : 'right';
}

/** Container for one exercise: owns prefs, previous-session reference and the add draft. */
export function ExerciseSection({ service, date, routineId, exercise, sets, expanded, reveal = false, prIds, card, onToggle, onSwap, onChanged }: Props) {
  const [prefs, setPrefs] = useState<ExercisePrefs | null>(null);
  const [prev, setPrev] = useState<{ date: string; sets: SetEntry[] } | undefined>();
  const [draft, setDraft] = useState<SetDraft>(FALLBACK);
  const [editing, setEditing] = useState(false);
  /** the − N + for today's sets is shown on the row itself */
  const [planning, setPlanning] = useState(false);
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
    if (!expanded) setFreshId(undefined); // reopening must not replay the entrance of an old set
    if (!expanded || !reveal) return;
    // Revealed once the expand has finished: scrolling while the body still grows would aim at the wrong height.
    const timer = setTimeout(() => root.current?.scrollIntoView({ block: 'nearest' }), COLLAPSE_MS);
    return () => clearTimeout(timer);
  }, [expanded, reveal]);

  // Prefill the next set when the exercise opens, a set is logged or removed, or the side to log
  // changes. Switching unit or unilateral is not a reason to throw away numbers already adjusted:
  // the unit is read when the suggestion is made, and adjusted numbers only follow the side.
  const sideNow = nextSide(sets, unilateral);
  // A drop is part of a set already logged: it is no reason to suggest the next set again.
  const setCount = mainSets(sets).length;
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

  /** How many sets to do today is decided on the spot and kept for this session only. */
  const plan = (count: number) =>
    run(async () => {
      await service.setPlannedSets(date, routineId, exercise, count);
      onChanged();
    });

  const groups = groupSets(sets);
  const brief = (s: SetEntry) => `${fmtNum(s.weight)}×${s.reps}`;
  const summary = groups.map((g) => [g.main, ...g.drops].map(brief).join('→')).join(' · ');
  const done = setCount;
  const planned = card?.planned;
  const complete = card?.complete ?? false;
  const comparison = prev ? compareSets(sets, prev.sets) : [];
  /** A set as the comparison shows it: with its drops, without its side (the row label has it). */
  const dropsById = new Map([...groups, ...groupSets(prev?.sets ?? [])].map((g) => [g.main.id, g.drops]));
  const cell = (s: SetEntry) => fmtSetChain({ ...s, side: 'both' }, dropsById.get(s.id) ?? []);
  const stepper = planned !== undefined && <PlannedStepper value={planned} done={done} busy={busy} onChange={plan} />;
  const sparkLabel = card ? `${SPARK_LABEL[card.spark.metric]}, últimas ${card.spark.values.length} sesiones` : '';

  return (
    <section ref={root} className={`exercise${expanded ? ' open' : ''}${complete ? ' done' : ''}`}>
      {/* The whole row opens the exercise; the set count on it is a control of its own, laid over. */}
      <div className={planning ? 'exercise-head planning' : 'exercise-head'}>
        <button type="button" className="exercise-toggle" aria-expanded={expanded} aria-label={exercise} onClick={onToggle} />
        <span className="exercise-status">
          {complete ? (
            <span className="done-mark" role="img" aria-label="Hecho">
              <CheckIcon size={15} />
            </span>
          ) : (
            <ProgressRing progress={planned ? done / planned : 0} size={26} stroke={3} />
          )}
        </span>
        <span className="exercise-text">
          <span className="exercise-name">{exercise}</span>
          <span className="exercise-summary">
            {planning && stepper ? (
              <>
                <span className="exercise-count-label">{done} de</span>
                {stepper}
                <button type="button" className="count-close" aria-label="Cerrar el conteo de series" onClick={() => setPlanning(false)}>
                  <CheckIcon size={18} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="exercise-count"
                  disabled={planned === undefined}
                  aria-label={`${done} de ${planned ?? '?'} series registradas. Cambiar cuántas series hacer hoy`}
                  onClick={() => setPlanning(true)}
                >
                  {done}/{planned ?? '–'}
                </button>
                {summary && <span className="exercise-sets">{summary}</span>}
                {card !== undefined && card.prCount > 0 && (
                  <span className="pr-badge" title="Récord personal de hoy">
                    PR
                  </span>
                )}
              </>
            )}
          </span>
        </span>
        {card && !planning && <Sparkline values={card.spark.values} label={sparkLabel} />}
        {card?.trend && !planning && <TrendGlyph trend={card.trend} />}
        <span className="chevron">
          <ChevronRightIcon size={18} />
        </span>
      </div>

      <div className="collapse" aria-hidden={!expanded}>
        {rendered && (
          <div className="exercise-body">
            <div className="prefs-row">
              <Segmented small label="Unidad" options={UNITS} value={unit} onChange={(u) => run(() => changePrefs({ unit: u }))} />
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
                Cambiar
              </button>
            </div>

            {stepper && (
              <div className="plan-row">
                <span className="plan-label">Series de hoy</span>
                {stepper}
              </div>
            )}

            {prev ? (
              <table className="compare">
                <thead>
                  <tr>
                    <th scope="col" aria-label="Serie" />
                    <th scope="col">Última · {fmtDate(prev.date)}</th>
                    <th scope="col">Hoy</th>
                    <th scope="col" aria-label="Cambio" />
                  </tr>
                </thead>
                <tbody>
                  {comparison.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      <td>{row.previous ? cell(row.previous) : '–'}</td>
                      <td className={row.today ? 'now' : undefined}>{row.today ? cell(row.today) : '–'}</td>
                      <td>{row.trend && <TrendGlyph trend={row.trend} size={14} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="prev">Sin sesión anterior</p>
            )}

            <SetList
              sets={sets}
              unilateral={unilateral}
              freshId={freshId}
              prIds={prIds}
              quickDrop
              onChanged={onChanged}
              onEditing={setEditing}
              // The rest starts after the last drop: a drop set has no rest inside it.
              onDropLogged={(drop) => restTimer.start(drop.createdAt)}
            />

            {!editing && (
              <SetForm
                draft={draft}
                unit={unit}
                unilateral={unilateral}
                submitLabel={`Agregar serie ${nextSetLabel(sets, addSide)}`}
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
