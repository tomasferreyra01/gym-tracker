import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dashboard } from '../../workout/domain/dashboard';
import { dayKeyOf, fromLocalDate } from '../../workout/domain/dates';
import { inWeekOrder, type UpcomingRoutine } from '../../workout/domain/schedule';
import type { Routine, RoutineId, SetEntry, WeekSchedule } from '../../workout/domain/types';
import { normalizeName } from '../../workout/domain/units';
import { DAY_LONG, routineTitle } from '../format';
import { useServices } from '../services';
import { useToday } from '../useToday';
import { ExercisePicker } from '../shared/ExercisePicker';
import { PlusIcon } from '../shared/icons';
import { RoutineChips } from '../shared/RoutineChips';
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

/** What the schedule says about the date being logged. */
interface Week {
  routines: Routine[];
  schedule: WeekSchedule;
  next?: UpcomingRoutine;
}

export function LogScreen({ active, dataVersion }: Props) {
  const { workout } = useServices();
  const date = useToday();
  // The routine picked by hand, remembered per date: a new date starts from its own default again.
  const [choice, setChoice] = useState<{ date: string; routineId: RoutineId } | null>(null);
  /** undefined until the first load; afterwards null means a rest day with nothing logged */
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

  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    const { routineId: planned, ...plan } = await workout.getDayPlan(date);
    // Without a pick made today: the routine already being logged, else the one on the schedule.
    // Both are read again on every load, so a schedule changed in Settings shows up right away.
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
  const ordered = useMemo(() => (week ? inWeekOrder(week.routines, week.schedule) : []), [week]);
  const titleOf = (id: RoutineId | null | undefined) => {
    const routine = week?.routines.find((r) => r.id === id);
    return routine ? routineTitle(routine.title) : undefined;
  };
  const resting = week !== null && routineId === null;

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{fmtToday(date)}</p>
        <h1>{resting ? 'Rest day' : (titleOf(routineId) ?? 'Log')}</h1>
      </header>
      {routineId && <TodayHero summary={board.summary} active={active} />}
      {week && (
        <div className="screen-bar">
          <RoutineChips label="Routine" routines={ordered} schedule={week.schedule} value={routineId ?? null} today={dayKeyOf(date)} onChange={pick} />
        </div>
      )}

      {resting && week && <RestDay next={week.next} title={titleOf(week.next?.routineId)} onStart={pick} />}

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
              Add exercise
            </button>
          </div>
        </>
      )}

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

/** Nothing on the schedule today and nothing logged: say so calmly, and offer what comes next. */
function RestDay({ next, title, onStart }: { next?: UpcomingRoutine; title?: string; onStart: (id: RoutineId) => void }) {
  return (
    <section className="group rest-day" aria-label="Rest day">
      <p className="rest-day-lead">Nothing planned for today.</p>
      <p className="rest-day-note">
        {next && title ? `Next up is ${title} on ${DAY_LONG[next.dayKey]}. ` : 'No routine is on the schedule yet. '}
        Pick a routine above to train anyway.
      </p>
      {next && title && (
        <button type="button" className="secondary" onClick={() => onStart(next.routineId)}>
          Start {title} now
        </button>
      )}
    </section>
  );
}
