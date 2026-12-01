import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dashboard } from '../../workout/domain/dashboard';
import { fromLocalDate } from '../../workout/domain/dates';
import type { Routine, RoutineId, SetEntry } from '../../workout/domain/types';
import { normalizeName } from '../../workout/domain/units';
import { routineTitle } from '../format';
import { useServices } from '../services';
import { useToday } from '../useToday';
import { ExercisePicker } from '../shared/ExercisePicker';
import { PlusIcon } from '../shared/icons';
import { Segmented } from '../shared/Segmented';
import { ExerciseSection } from './ExerciseSection';
import { TodayHero } from './TodayHero';

function fmtToday(date: string): string {
  return fromLocalDate(date).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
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

export function LogScreen({ active, dataVersion }: Props) {
  const { workout } = useServices();
  const date = useToday();
  // The routine picked by hand, remembered per date: a new date starts from its own default again.
  const [choice, setChoice] = useState<{ date: string; routineId: RoutineId } | null>(null);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [routineId, setRoutineId] = useState<RoutineId | null>(null);
  const [exercises, setExercises] = useState<string[]>([]);
  const [daySets, setDaySets] = useState<SetEntry[]>([]);
  const [prIds, setPrIds] = useState<ReadonlySet<string>>(new Set());
  const [board, setBoard] = useState<Dashboard>(EMPTY);
  const [open, setOpen] = useState<string | null>(null);
  /** exercise just added or swapped in: scrolled into view once it is rendered */
  const [reveal, setReveal] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerMode>(null);
  const [catalog, setCatalog] = useState<string[]>([]);

  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    const plan = await workout.getDayPlan(date);
    // Default: the routine already being logged today, else the one planned for the weekday.
    const picked = choice?.date === date && plan.routines.some((r) => r.id === choice.routineId) ? choice.routineId : plan.routineId;
    const [session, sets] = await Promise.all([picked ? workout.getSession(date, picked) : [], workout.getDaySets(date)]);
    const { prIds: records, ...dashboard } = picked ? await workout.getDashboard(date, picked, session) : { ...EMPTY, prIds: new Set<string>() };
    if (request !== latest.current) return; // a newer reload (other routine/date) already took over
    setRoutines(plan.routines);
    setRoutineId(picked);
    setExercises(session);
    setDaySets(sets);
    setPrIds(records);
    setBoard(dashboard);
  }, [workout, date, choice]);

  useEffect(() => {
    if (active) void reload();
  }, [reload, active, dataVersion]);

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

  const title = routines.find((r) => r.id === routineId)?.title;
  const cards = useMemo(() => new Map(board.cards.map((c) => [normalizeName(c.exercise), c])), [board]);

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{fmtToday(date)}</p>
        <h1>{title ? routineTitle(title) : 'Log'}</h1>
      </header>
      <TodayHero summary={board.summary} active={active} />
      <div className="screen-bar">
        <Segmented
          label="Routine"
          options={routines.map((r) => ({ value: r.id, label: routineTitle(r.title) }))}
          value={routineId ?? undefined}
          onChange={(id) => {
            setChoice({ date, routineId: id });
            setOpen(null);
            setReveal(null);
          }}
        />
      </div>

      <div className="exercise-list">
        {routineId !== null && exercises.map((name) => (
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
          Add exercise
        </button>
      </div>

      {picker && (
        <ExercisePicker
          title={picker.kind === 'swap' ? `Swap ${picker.from}` : 'Add exercise'}
          catalog={catalog}
          onPick={(n) => void onPick(n)}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
