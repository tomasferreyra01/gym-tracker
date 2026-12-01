import { useCallback, useEffect, useState } from 'react';
import { addExercise, moveExercise, removeExercise } from '../../workout/domain/templates';
import { DAY_KEYS, type DayKey, type DayTemplate } from '../../workout/domain/types';
import { useServices } from '../services';
import { ExercisePicker } from '../shared/ExercisePicker';
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from '../shared/icons';
import { Segmented } from '../shared/Segmented';
import { useConfirm } from '../shared/useConfirm';
import { notices } from '../notices';

const DAY_OPTIONS = DAY_KEYS.map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1) }));

/** Minimal editor for the default day templates: reorder, remove, add (with autocomplete), reset. */
export function TemplateEditor() {
  const { workout } = useServices();
  const [templates, setTemplates] = useState<DayTemplate[]>([]);
  const [day, setDay] = useState<DayKey>('mon');
  const [catalog, setCatalog] = useState<string[] | null>(null);

  useEffect(() => {
    void workout.getTemplates().then(setTemplates);
  }, [workout]);

  const current = templates.find((t) => t.dayKey === day);

  const update = useCallback(
    async (next: DayTemplate) => {
      setTemplates((all) => all.map((t) => (t.dayKey === next.dayKey ? next : t)));
      await workout.saveTemplate(next);
    },
    [workout],
  );

  // `reset` already stores the defaults: only the list on screen needs replacing.
  const reset = useConfirm(() => {
    workout
      .resetTemplate(day)
      .then((fresh) => setTemplates((all) => all.map((t) => (t.dayKey === fresh.dayKey ? fresh : t))))
      .catch(notices.reportError);
  });

  if (!current) return null;

  return (
    <section className="section">
      <h2 className="section-label">Day templates</h2>
      <Segmented
        label="Day"
        options={DAY_OPTIONS}
        value={day}
        onChange={(d) => {
          reset.cancel();
          setDay(d);
        }}
      />
      <ol className="group template-list">
        {current.exercises.map((name, i) => (
          <li key={name}>
            <span className="template-name">{name}</span>
            <span className="template-actions">
              <button type="button" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => void update(moveExercise(current, i, i - 1))}>
                <ArrowUpIcon size={20} />
              </button>
              <button
                type="button"
                aria-label={`Move ${name} down`}
                disabled={i === current.exercises.length - 1}
                onClick={() => void update(moveExercise(current, i, i + 1))}
              >
                <ArrowDownIcon size={20} />
              </button>
              <button type="button" aria-label={`Remove ${name}`} onClick={() => void update(removeExercise(current, name))}>
                <CloseIcon size={20} />
              </button>
            </span>
          </li>
        ))}
      </ol>
      <div className="form-actions">
        <button type="button" className={reset.armed ? 'danger' : 'secondary'} aria-live="polite" onClick={reset.trigger}>
          {reset.armed ? 'Tap again to reset' : 'Reset day'}
        </button>
        <button type="button" className="primary" onClick={() => void workout.getCatalog().then(setCatalog)}>
          Add exercise
        </button>
      </div>
      {catalog && (
        <ExercisePicker
          title={`Add to ${current.title}`}
          catalog={catalog}
          onClose={() => setCatalog(null)}
          onPick={(raw) => {
            setCatalog(null);
            void workout.canonicalName(raw).then((name) => update(addExercise(current, name)));
          }}
        />
      )}
    </section>
  );
}
