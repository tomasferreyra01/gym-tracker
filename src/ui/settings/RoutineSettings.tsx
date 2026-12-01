import { useEffect, useState } from 'react';
import { DEFAULT_ROUTINES } from '../../workout/domain/defaults';
import { cleanRoutineTitle, inWeekOrder, MAX_ROUTINE_TITLE } from '../../workout/domain/schedule';
import { addExercise, moveExercise, removeExercise } from '../../workout/domain/templates';
import { DAY_KEYS, type DayKey, type Routine, type RoutineId, type WeekSchedule } from '../../workout/domain/types';
import { DAY_LONG, routineTitle } from '../format';
import { useServices } from '../services';
import { ExercisePicker } from '../shared/ExercisePicker';
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, CloseIcon, PlusIcon } from '../shared/icons';
import { RoutineChips } from '../shared/RoutineChips';
import { useAction } from '../shared/useAction';
import { useConfirm } from '../shared/useConfirm';

const REST = '';
const isSeeded = (id: RoutineId) => DEFAULT_ROUTINES.some((r) => r.id === id);

/**
 * Container for the two things that define the training week: which routine is done on which
 * weekday, and what each routine consists of. They share the list of routines, so a routine
 * renamed or deleted below is right away what the schedule offers.
 */
export function RoutineSettings() {
  const { workout } = useServices();
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [schedule, setSchedule] = useState<WeekSchedule | null>(null);
  const [selected, setSelected] = useState<RoutineId | null>(null);
  const [creating, setCreating] = useState(false);
  const [catalog, setCatalog] = useState<string[] | null>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    run(async () => {
      const [list, week] = await Promise.all([workout.getRoutines(), workout.getSchedule()]);
      setRoutines(list);
      setSchedule(week);
    });
  }, [workout, run]);

  const ordered = schedule ? inWeekOrder(routines, schedule) : routines;
  const current = routines.find((r) => r.id === selected) ?? ordered[0];

  const replace = (next: Routine) => setRoutines((all) => all.map((r) => (r.id === next.id ? next : r)));
  const update = (next: Routine) =>
    run(async () => {
      replace(next);
      await workout.saveRoutine(next);
    });

  const assign = (day: DayKey, value: string) =>
    run(async () => {
      if (!schedule) return;
      const next = { ...schedule, [day]: value === REST ? null : value };
      setSchedule(next);
      await workout.saveSchedule(next);
    });

  const create = (title: string) =>
    run(async () => {
      const routine = await workout.createRoutine(title);
      if (!routine) return;
      setRoutines((all) => [...all, routine]);
      setSelected(routine.id);
      setCreating(false);
    });

  // `resetRoutine` already stores the defaults: only the list on screen needs replacing.
  const reset = useConfirm(() =>
    run(async () => {
      const fresh = current && (await workout.resetRoutine(current.id));
      if (fresh) replace(fresh);
    }),
  );
  const remove = useConfirm(() =>
    run(async () => {
      if (!current) return;
      setSchedule(await workout.deleteRoutine(current.id));
      setRoutines((all) => all.filter((r) => r.id !== current.id));
      setSelected(null);
    }),
  );
  const disarm = () => {
    reset.cancel();
    remove.cancel();
  };

  if (!schedule || !current) return null;

  return (
    <>
      <section className="section">
        <h2 className="section-label">Schedule</h2>
        <div className="group schedule-list">
          {DAY_KEYS.map((day) => {
            // A routine that no longer exists reads as rest, which is how the Log treats it.
            const value = routines.some((r) => r.id === schedule[day]) ? (schedule[day] as string) : REST;
            return (
              <label key={day} className="schedule-row">
                <span className="schedule-day">{DAY_LONG[day]}</span>
                <span className={value === REST ? 'schedule-pick is-rest' : 'schedule-pick'}>
                  <select value={value} disabled={busy} onChange={(e) => assign(day, e.target.value)}>
                    <option value={REST}>Rest</option>
                    {routines.map((r) => (
                      <option key={r.id} value={r.id}>
                        {routineTitle(r.title)}
                      </option>
                    ))}
                  </select>
                  <ChevronRightIcon size={16} />
                </span>
              </label>
            );
          })}
        </div>
        <p className="section-note">
          The routine the Log tab opens with on each day. Any routine can still be picked on any day, and each one is compared with its own previous
          session whatever day that was. Stored on this device only.
        </p>
      </section>

      <section className="section">
        <h2 className="section-label">Routines</h2>
        <RoutineChips
          wrap
          label="Routine"
          routines={ordered}
          schedule={schedule}
          value={creating ? null : current.id}
          onChange={(id) => {
            disarm();
            setCreating(false);
            setSelected(id);
          }}
        >
          <button
            type="button"
            className={creating ? 'chip active' : 'chip'}
            aria-pressed={creating}
            onClick={() => {
              disarm();
              setCreating(!creating);
            }}
          >
            <PlusIcon size={16} />
            New
          </button>
        </RoutineChips>

        {creating ? (
          <NewRoutine busy={busy} onCreate={create} onCancel={() => setCreating(false)} />
        ) : (
          <>
            <div className="group">
              <RoutineName routine={current} onRename={(title) => update({ ...current, title })} />
            </div>
            {current.exercises.length > 0 ? (
              <ol className="group template-list">
                {current.exercises.map((name, i) => (
                  <li key={name}>
                    <span className="template-name">{name}</span>
                    <span className="template-actions">
                      <button type="button" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => update(moveExercise(current, i, i - 1))}>
                        <ArrowUpIcon size={20} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${name} down`}
                        disabled={i === current.exercises.length - 1}
                        onClick={() => update(moveExercise(current, i, i + 1))}
                      >
                        <ArrowDownIcon size={20} />
                      </button>
                      <button type="button" aria-label={`Remove ${name}`} onClick={() => update(removeExercise(current, name))}>
                        <CloseIcon size={20} />
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty">No exercises yet.</p>
            )}
            <div className="form-actions">
              {isSeeded(current.id) && (
                <button type="button" className={reset.armed ? 'danger' : 'secondary'} aria-live="polite" onClick={reset.trigger}>
                  {reset.armed ? 'Tap again to reset' : 'Reset'}
                </button>
              )}
              <button type="button" className="primary" onClick={() => void workout.getCatalog().then(setCatalog)}>
                Add exercise
              </button>
            </div>
            {routines.length > 1 && (
              <button type="button" className={remove.armed ? 'ghost delete-routine armed' : 'ghost delete-routine'} aria-live="polite" onClick={remove.trigger}>
                {remove.armed ? 'Tap again to delete (logged sets are kept)' : `Delete ${routineTitle(current.title)}`}
              </button>
            )}
          </>
        )}

        {catalog && (
          <ExercisePicker
            title={`Add to ${routineTitle(current.title)}`}
            catalog={catalog}
            onClose={() => setCatalog(null)}
            onPick={(raw) => {
              setCatalog(null);
              run(async () => {
                const next = addExercise(current, await workout.canonicalName(raw));
                replace(next);
                await workout.saveRoutine(next);
              });
            }}
          />
        )}
      </section>
    </>
  );
}

/** The routine's name, saved when the field is left or Return is pressed; a blank name is undone. */
function RoutineName({ routine, onRename }: { routine: Routine; onRename: (title: string) => void }) {
  // Shown the way every screen shows it ("PUSH" reads "Push"); it is stored as typed once edited.
  const shown = routineTitle(routine.title);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [routine.id, shown]);
  const commit = () => {
    const title = cleanRoutineTitle(text);
    if (title && title !== shown) onRename(title);
    else setText(shown);
  };
  return (
    <label className="field">
      <span>Name</span>
      <input
        className="text-input"
        type="text"
        enterKeyHint="done"
        autoComplete="off"
        maxLength={MAX_ROUTINE_TITLE}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}

function NewRoutine({ busy, onCreate, onCancel }: { busy: boolean; onCreate: (title: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const title = cleanRoutineTitle(text);
  return (
    <form
      className="new-routine"
      onSubmit={(e) => {
        e.preventDefault();
        if (title) onCreate(title);
      }}
    >
      <div className="group">
        <label className="field">
          <span>Name of the new routine</span>
          <input
            className="text-input"
            type="text"
            enterKeyHint="done"
            autoComplete="off"
            autoFocus
            placeholder="Legs, Arms, Full body…"
            maxLength={MAX_ROUTINE_TITLE}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </div>
      <div className="form-actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy || !title}>
          Create routine
        </button>
      </div>
    </form>
  );
}
