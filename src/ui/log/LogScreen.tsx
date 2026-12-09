import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dashboard } from '../../workout/domain/dashboard';
import type { DayPlan } from '../../workout/application/workoutService';
import { fromLocalDate } from '../../workout/domain/dates';
import type { RoutineId, SetEntry } from '../../workout/domain/types';
import { normalizeName } from '../../workout/domain/units';
import { activeOrder, inWeekOrder } from '../../workout/domain/weeklyOrder';
import { routineTitle } from '../format';
import { useServices } from '../services';
import { useToday } from '../useToday';
import { ExercisePicker } from '../shared/ExercisePicker';
import { PlusIcon } from '../shared/icons';
import { RoutineChips } from '../shared/RoutineChips';
import { ExerciseSection } from './ExerciseSection';
import { WatchActivityCards, WatchKeyNote } from '../watch/WatchActivityCard';
import { useWatchDays } from '../watch/useWatchDays';
import { TodayHero } from './TodayHero';

/** "Martes, 8 dic": es-AR writes weekdays in lowercase, the rest of the app capitalizes them. */
function fmtToday(date: string): string {
  const text = fromLocalDate(date).toLocaleDateString('es-AR', { weekday: 'long', month: 'short', day: 'numeric' });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const EMPTY: Dashboard = { cards: [], summary: { setsDone: 0, setsPlanned: 0, progress: 0, volumeKg: 0, prCount: 0 } };

const same = (a: string | null, b: string) => a !== null && normalizeName(a) === normalizeName(b);

type PickerMode = { kind: 'extra' } | { kind: 'swap'; from: string } | null;

interface Props {
  /** false while another tab is shown (the screen stays mounted to keep its drafts) */
  active: boolean;
  /** changes when sync modified local data */
  dataVersion: number;
}

/** Where the training week stands on the date being logged. */
type Week = Omit<DayPlan, 'routineId'>;

export function LogScreen({ active, dataVersion }: Props) {
  const { workout } = useServices();
  const date = useToday();
  // The routine picked by hand, remembered per date: a new date starts from its own default again.
  const [choice, setChoice] = useState<{ date: string; routineId: RoutineId } | null>(null);
  /** undefined until the first load; afterwards null means nothing logged today and nothing left to suggest */
  const [routineId, setRoutineId] = useState<RoutineId | null>();
  const [week, setWeek] = useState<Week | null>(null);
  const [exercises, setExercises] = useState<string[]>([]);
  const [daySets, setDaySets] = useState<SetEntry[]>([]);
  const [prIds, setPrIds] = useState<ReadonlySet<string>>(new Set());
  const [board, setBoard] = useState<Dashboard>(EMPTY);
  const [open, setOpen] = useState<string | null>(null);
  /** exercise just added or swapped in: scrolled into view once it is rendered */
  const [reveal, setReveal] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerMode>(null);
  const [catalog, setCatalog] = useState<string[]>([]);

  const todayOnly = useMemo(() => [date], [date]);
  const watchRange = useWatchDays(todayOnly, active);

  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    const { routineId: planned, ...plan } = await workout.getDayPlan(date);
    // Without a pick made today: the routine already being logged, else the next of the weekly
    // order. Both are read again on every load, so an order changed in Settings shows up right away.
    const picked = choice?.date === date && plan.routines.some((r) => r.id === choice.routineId) ? choice.routineId : planned;
    const [session, sets] = await Promise.all([picked ? workout.getSession(date, picked) : [], workout.getDaySets(date)]);
    const { prIds: records, ...dashboard } = picked ? await workout.getDashboard(date, picked, session) : { ...EMPTY, prIds: new Set<string>() };
    if (request !== latest.current) return; // a newer reload (other routine/date) already took over
    setWeek(plan);
    setRoutineId(picked);
    setExercises(session);
    setDaySets(sets);
    setPrIds(records);
    setBoard(dashboard);
  }, [workout, date, choice]);

  useEffect(() => {
    if (active) void reload();
  }, [reload, active, dataVersion]);

  const pick = (id: RoutineId) => {
    setChoice({ date, routineId: id });
    setOpen(null);
    setReveal(null);
  };

  const openPicker = async (mode: Exclude<PickerMode, null>) => {
    setCatalog(await workout.getCatalog());
    setPicker(mode);
  };

  const onPick = async (raw: string) => {
    const mode = picker;
    setPicker(null);
    if (!mode || !routineId) return;
    const name = await workout.canonicalName(raw);
    if (mode.kind === 'swap') await workout.swapExercise(date, routineId, mode.from, name);
    else await workout.addExtraExercise(date, routineId, name);
    await reload();
    // The list may spell it differently (an exercise already shown, typed without its accent).
    setOpen(name);
    setReveal(name);
  };

  const cards = useMemo(() => new Map(board.cards.map((c) => [normalizeName(c.exercise), c])), [board]);
  const ordered = useMemo(() => (week ? inWeekOrder(week.routines, week.order) : []), [week]);
  const inOrder = useMemo(() => (week ? activeOrder(week.order, week.routines) : []), [week]);
  const titleOf = (id: RoutineId | null | undefined) => {
    const routine = week?.routines.find((r) => r.id === id);
    return routine ? routineTitle(routine.title) : undefined;
  };
  // Nothing open: every routine of the order is done this week, or there is no order to follow.
  const idle = week !== null && routineId === null;
  const complete = idle && inOrder.length > 0;

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{fmtToday(date)}</p>
        <h1>{complete ? 'Semana completa' : (titleOf(routineId) ?? 'Registrar')}</h1>
      </header>
      {routineId && <TodayHero summary={board.summary} active={active} />}
      {week && (
        <div className="screen-bar">
          <RoutineChips
            label="Rutina"
            routines={ordered}
            order={inOrder}
            done={week.done}
            suggested={week.suggested}
            value={routineId ?? null}
            onChange={pick}
          />
        </div>
      )}

      {idle && <WeekIdle first={titleOf(inOrder[0])} />}

      {routineId && (
        <>
          <div className="exercise-list">
            {exercises.map((name) => (
              <ExerciseSection
                key={name}
                service={workout}
                date={date}
                routineId={routineId}
                exercise={name}
                sets={daySets.filter((s) => normalizeName(s.exercise) === normalizeName(name))}
                expanded={same(open, name)}
                reveal={same(reveal, name)}
                prIds={prIds}
                card={cards.get(normalizeName(name))}
                onToggle={() => {
                  setReveal(null);
                  setOpen(same(open, name) ? null : name);
                }}
                onSwap={() => void openPicker({ kind: 'swap', from: name })}
                onChanged={() => void reload()}
              />
            ))}
          </div>

          <div className="group">
            <button type="button" className="row add-exercise" onClick={() => void openPicker({ kind: 'extra' })}>
              <PlusIcon size={20} />
              Agregar ejercicio
            </button>
          </div>
        </>
      )}

      <WatchActivityCards range={watchRange} date={date} />
      <WatchKeyNote range={watchRange} />

      {picker && (
        <ExercisePicker
          title={picker.kind === 'swap' ? `Cambiar ${picker.from}` : 'Agregar ejercicio'}
          catalog={catalog}
          onPick={(n) => void onPick(n)}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

/**
 * Nothing left to suggest and nothing logged today: say so calmly. `first` is the routine the
 * week starts from, missing when the weekly order is empty.
 */
function WeekIdle({ first }: { first?: string }) {
  return (
    <section className="group rest-day" aria-label={first ? 'Semana completa' : 'Sin orden semanal'}>
      <p className="rest-day-lead">{first ? 'Hiciste todas las rutinas de tu semana.' : 'Tu orden semanal está vacío.'}</p>
      <p className="rest-day-note">
        {first ? `El lunes arranca de nuevo con ${first}. Elegí una rutina arriba para entrenar igual.` : 'Agregale rutinas en Ajustes o elegí una arriba para entrenar ahora.'}
      </p>
    </section>
  );
}
