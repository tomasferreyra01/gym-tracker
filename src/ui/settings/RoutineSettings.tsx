import { useEffect, useState } from 'react';
import { DEFAULT_ROUTINES } from '../../workout/domain/defaults';
import { cleanRoutineTitle, MAX_ROUTINE_TITLE } from '../../workout/domain/routines';
import { addExercise, moveExercise, removeExercise } from '../../workout/domain/templates';
import type { Routine, RoutineId, WeeklyOrder } from '../../workout/domain/types';
import { activeOrder, addToOrder, inWeekOrder, moveInOrder, removeFromOrder } from '../../workout/domain/weeklyOrder';
import { routineTitle } from '../format';
import { useServices } from '../services';
import { ExercisePicker } from '../shared/ExercisePicker';
import { ArrowDownIcon, ArrowUpIcon, CloseIcon, PlusIcon } from '../shared/icons';
import { RoutineChips } from '../shared/RoutineChips';
import { useAction } from '../shared/useAction';
import { useConfirm } from '../shared/useConfirm';

const isSeeded = (id: RoutineId) => DEFAULT_ROUTINES.some((r) => r.id === id);

/**
 * Container for the two things that define the training week: the order routines are done in,
 * and what each routine consists of. They share the list of routines, so a routine renamed,
 * created or deleted below is right away what the weekly order shows and offers.
 */
export function RoutineSettings() {
  const { workout } = useServices();
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [stored, setStored] = useState<WeeklyOrder | null>(null);
  const [selected, setSelected] = useState<RoutineId | null>(null);
  const [creating, setCreating] = useState(false);
  const [catalog, setCatalog] = useState<string[] | null>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    run(async () => {
      const [list, week] = await Promise.all([workout.getRoutines(), workout.getWeeklyOrder()]);
      setRoutines(list);
      setStored(week);
    });
  }, [workout, run]);

  // A routine that no longer exists is not shown, which is how the Log treats it.
  const order = stored ? activeOrder(stored, routines) : [];
  const ordered = inWeekOrder(routines, order);
  const outside = ordered.filter((r) => !order.includes(r.id));
  const current = routines.find((r) => r.id === selected) ?? ordered[0];

  const replace = (next: Routine) => setRoutines((all) => all.map((r) => (r.id === next.id ? next : r)));
  const update = (next: Routine) =>
    run(async () => {
      replace(next);
      await workout.saveRoutine(next);
    });

  const reorder = (next: WeeklyOrder) =>
    run(async () => {
      setStored(next);
      await workout.saveWeeklyOrder(next);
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
      setStored(await workout.deleteRoutine(current.id));
      setRoutines((all) => all.filter((r) => r.id !== current.id));
      setSelected(null);
    }),
  );
  const disarm = () => {
    reset.cancel();
    remove.cancel();
  };

  if (!stored || !current) return null;

  return (
    <>
      <section className="section">
        <h2 className="section-label">Orden semanal</h2>
        {order.length > 0 ? (
          <ol className="group template-list">
            {order.map((id, i) => {
              const title = routineTitle(routines.find((r) => r.id === id)?.title ?? id);
              return (
                <li key={id}>
                  <span className="order-position" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="template-name">{title}</span>
                  <span className="template-actions">
                    <button type="button" aria-label={`Mover ${title} antes en la semana`} disabled={busy || i === 0} onClick={() => reorder(moveInOrder(order, i, i - 1))}>
                      <ArrowUpIcon size={20} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Mover ${title} después en la semana`}
                      disabled={busy || i === order.length - 1}
                      onClick={() => reorder(moveInOrder(order, i, i + 1))}
                    >
                      <ArrowDownIcon size={20} />
                    </button>
                    <button type="button" aria-label={`Quitar ${title} del orden semanal`} disabled={busy} onClick={() => reorder(removeFromOrder(order, id))}>
                      <CloseIcon size={20} />
                    </button>
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="empty">Todavía no hay rutinas en el orden semanal.</p>
        )}
        {outside.length > 0 && (
          <div className="routine-chips wrap" role="group" aria-label="Agregar al orden semanal">
            {outside.map((r) => (
              <button key={r.id} type="button" className="chip" disabled={busy} onClick={() => reorder(addToOrder(order, r.id))}>
                <PlusIcon size={16} />
                {routineTitle(r.title)}
              </button>
            ))}
          </div>
        )}
        <p className="section-note">
          Cada semana arranca de nuevo desde arriba. Si faltás un día, la siguiente rutina te espera. Igual podés elegir cualquier rutina cualquier día desde la
          pestaña Registrar. Se guarda solo en este dispositivo.
        </p>
      </section>

      <section className="section">
        <h2 className="section-label">Rutinas</h2>
        <RoutineChips
          wrap
          label="Rutina"
          routines={ordered}
          order={order}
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
            Nueva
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
                      <button type="button" aria-label={`Subir ${name}`} disabled={i === 0} onClick={() => update(moveExercise(current, i, i - 1))}>
                        <ArrowUpIcon size={20} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Bajar ${name}`}
                        disabled={i === current.exercises.length - 1}
                        onClick={() => update(moveExercise(current, i, i + 1))}
                      >
                        <ArrowDownIcon size={20} />
                      </button>
                      <button type="button" aria-label={`Quitar ${name}`} onClick={() => update(removeExercise(current, name))}>
                        <CloseIcon size={20} />
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty">Todavía no hay ejercicios.</p>
            )}
            <div className="form-actions">
              {isSeeded(current.id) && (
                <button type="button" className={reset.armed ? 'danger' : 'secondary'} aria-live="polite" onClick={reset.trigger}>
                  {reset.armed ? 'Tocá de nuevo para restablecer' : 'Restablecer'}
                </button>
              )}
              <button type="button" className="primary" onClick={() => void workout.getCatalog().then(setCatalog)}>
                Agregar ejercicio
              </button>
            </div>
            {routines.length > 1 && (
              <button type="button" className={remove.armed ? 'ghost delete-routine armed' : 'ghost delete-routine'} aria-live="polite" onClick={remove.trigger}>
                {remove.armed ? 'Tocá de nuevo para borrar (las series registradas se conservan)' : `Borrar ${routineTitle(current.title)}`}
              </button>
            )}
          </>
        )}

        {catalog && (
          <ExercisePicker
            title={`Agregar a ${routineTitle(current.title)}`}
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
      <span>Nombre</span>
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
          <span>Nombre de la nueva rutina</span>
          <input
            className="text-input"
            type="text"
            enterKeyHint="done"
            autoComplete="off"
            autoFocus
            placeholder="Piernas, Brazos, Cuerpo completo…"
            maxLength={MAX_ROUTINE_TITLE}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </div>
      <div className="form-actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="primary" disabled={busy || !title}>
          Crear rutina
        </button>
      </div>
    </form>
  );
}
