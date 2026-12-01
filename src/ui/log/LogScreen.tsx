import { useCallback, useEffect, useState } from 'react';
import { dayKeyFor, toLocalDate } from '../../workout/domain/dates';
import { DAY_KEYS, type DayKey, type SetEntry } from '../../workout/domain/types';
import { normalizeName } from '../../workout/domain/units';
import { useServices } from '../services';
import { ExercisePicker } from '../shared/ExercisePicker';
import { Segmented } from '../shared/Segmented';
import { ExerciseSection } from './ExerciseSection';

const DAY_LABELS: Record<DayKey, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri' };
const DAY_OPTIONS = DAY_KEYS.map((k) => ({ value: k, label: DAY_LABELS[k] }));

type PickerMode = { kind: 'extra' } | { kind: 'swap'; from: string } | null;

export function LogScreen() {
  const { workout } = useServices();
  const [date] = useState(() => toLocalDate());
  const [dayKey, setDayKey] = useState<DayKey>(() => dayKeyFor());
  const [title, setTitle] = useState('');
  const [exercises, setExercises] = useState<string[]>([]);
  const [daySets, setDaySets] = useState<SetEntry[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerMode>(null);
  const [catalog, setCatalog] = useState<string[]>([]);

  const reload = useCallback(async () => {
    const [session, sets, templates] = await Promise.all([
      workout.getSession(date, dayKey),
      workout.getDaySets(date),
      workout.getTemplates(),
    ]);
    setExercises(session.exercises);
    setDaySets(sets);
    setTitle(templates.find((t) => t.dayKey === dayKey)?.title ?? '');
  }, [workout, date, dayKey]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const openPicker = async (mode: Exclude<PickerMode, null>) => {
    setCatalog(await workout.getCatalog());
    setPicker(mode);
  };

  const onPick = async (raw: string) => {
    const mode = picker;
    setPicker(null);
    if (!mode) return;
    const name = await workout.canonicalName(raw);
    if (mode.kind === 'swap') await workout.swapExercise(date, mode.from, name);
    else await workout.addExtraExercise(date, name);
    setOpen(name);
    await reload();
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <h1>{title || 'Log'}</h1>
        <Segmented label="Day" options={DAY_OPTIONS} value={dayKey} onChange={(k) => { setDayKey(k); setOpen(null); }} />
      </header>

      <div className="exercise-list">
        {exercises.map((name) => (
          <ExerciseSection
            key={name}
            service={workout}
            date={date}
            dayKey={dayKey}
            exercise={name}
            sets={daySets.filter((s) => normalizeName(s.exercise) === normalizeName(name))}
            expanded={open === name}
            onToggle={() => setOpen(open === name ? null : name)}
            onSwap={() => void openPicker({ kind: 'swap', from: name })}
            onChanged={() => void reload()}
          />
        ))}
      </div>

      <button type="button" className="add-exercise" onClick={() => void openPicker({ kind: 'extra' })}>
        + Add exercise
      </button>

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
