import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dashboard } from '../../workout/domain/dashboard';
import { dayKeyFor, fromLocalDate } from '../../workout/domain/dates';
import { DAY_KEYS, type DayKey, type SetEntry } from '../../workout/domain/types';
import { normalizeName } from '../../workout/domain/units';
import { sentenceCase } from '../format';
import { useServices } from '../services';
import { useToday } from '../useToday';
import { ExercisePicker } from '../shared/ExercisePicker';
import { PlusIcon } from '../shared/icons';
import { Segmented } from '../shared/Segmented';
import { ExerciseSection } from './ExerciseSection';
import { TodayHero } from './TodayHero';

const DAY_LABELS: Record<DayKey, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri' };
const DAY_OPTIONS = DAY_KEYS.map((k) => ({ value: k, label: DAY_LABELS[k] }));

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
  // The day template in use, remembered per date: a new date starts from its own default again.
  const [choice, setChoice] = useState<{ date: string; dayKey: DayKey } | null>(null);
  const dayKey = choice?.date === date ? choice.dayKey : dayKeyFor(fromLocalDate(date));
  const [title, setTitle] = useState('');
  const [exercises, setExercises] = useState<string[]>([]);
  const [daySets, setDaySets] = useState<SetEntry[]>([]);
  const [prIds, setPrIds] = useState<ReadonlySet<string>>(new Set());
  const [board, setBoard] = useState<Dashboard>(EMPTY);
  const [open, setOpen] = useState<string | null>(null);
  /** exercise just added or swapped in: scrolled into view once it is rendered */
  const [reveal, setReveal] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerMode>(null);
  const [catalog, setCatalog] = useState<string[]>([]);

  // Default for a date: the day already being logged (app relaunched mid-session), else the weekday.
  useEffect(() => {
    let live = true;
    void workout.getDaySets(date).then((sets) => {
      const logged = sets.reduce<SetEntry | undefined>((last, s) => (!last || s.createdAt > last.createdAt ? s : last), undefined);
      if (live) setChoice((c) => (c?.date === date ? c : { date, dayKey: logged?.dayKey ?? dayKeyFor(fromLocalDate(date)) }));
    });
    return () => {
      live = false;
    };
  }, [workout, date]);

  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    const [session, sets, templates] = await Promise.all([workout.getSession(date, dayKey), workout.getDaySets(date), workout.getTemplates()]);
    const { prIds: records, ...dashboard } = await workout.getDashboard(date, dayKey, session);
    if (request !== latest.current) return; // a newer reload (other day/date) already took over
    setExercises(session);
    setDaySets(sets);
    setPrIds(records);
    setBoard(dashboard);
    setTitle(templates.find((t) => t.dayKey === dayKey)?.title ?? '');
  }, [workout, date, dayKey]);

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
    if (!mode) return;
    const name = await workout.canonicalName(raw);
    if (mode.kind === 'swap') await workout.swapExercise(date, dayKey, mode.from, name);
    else await workout.addExtraExercise(date, dayKey, name);
    await reload();
    // The list may spell it differently (an exercise already shown, typed without its accent).
    setOpen(name);
    setReveal(name);
  };

  const cards = useMemo(() => new Map(board.cards.map((c) => [normalizeName(c.exercise), c])), [board]);

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{fmtToday(date)}</p>
        <h1>{title ? sentenceCase(title) : 'Log'}</h1>
      </header>
      <TodayHero summary={board.summary} active={active} />
      <div className="screen-bar">
        <Segmented
          label="Day"
          options={DAY_OPTIONS}
          value={dayKey}
          onChange={(k) => {
            setChoice({ date, dayKey: k });
            setOpen(null);
            setReveal(null);
          }}
        />
      </div>

      <div className="exercise-list">
        {exercises.map((name) => (
          <ExerciseSection
            key={name}
            service={workout}
            date={date}
            dayKey={dayKey}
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
