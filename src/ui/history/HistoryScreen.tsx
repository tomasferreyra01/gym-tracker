import { useCallback, useEffect, useState } from 'react';
import { groupSessions, type SessionGroup } from '../../workout/domain/stats';
import type { SetEntry } from '../../workout/domain/types';
import { fmtSet } from '../format';
import { SetForm, type SetDraft } from '../log/SetForm';
import { useServices } from '../services';
import { useAction } from '../shared/useAction';

const PAGE = 20;
const DAY_TITLE = { mon: 'Push', tue: 'Pull', wed: 'Squat', thu: 'Upper', fri: 'Hamstring' } as const;

function fmtLongDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

const toDraft = (s: SetEntry): SetDraft => ({ weight: s.weight, reps: s.reps, side: s.side, rir: s.rir, note: s.note ?? '' });

/** Container: sessions newest first; tapping a set opens the same edit form used on the Log tab. */
export function HistoryScreen({ active, dataVersion }: { active: boolean; dataVersion: number }) {
  const { ports, workout } = useServices();
  const { busy, run } = useAction();
  const [sessions, setSessions] = useState<SessionGroup[] | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<{ set: SetEntry; draft: SetDraft } | null>(null);

  const load = useCallback(async () => setSessions(groupSessions(await ports.sets.listAll())), [ports]);
  // Reloads when the tab is shown again (sets logged meanwhile) and when sync changed local data.
  useEffect(() => {
    if (active) void load();
  }, [load, active, dataVersion]);

  const save = async () => {
    if (!editing) return;
    const { draft, set } = editing;
    await workout.updateSet(set.id, { weight: draft.weight, reps: draft.reps, rir: draft.rir, note: draft.note, side: draft.side });
    setEditing(null);
    await load();
  };
  const remove = async () => {
    if (!editing) return;
    await workout.deleteSet(editing.set.id);
    setEditing(null);
    await load();
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <h1>History</h1>
      </header>
      {sessions === null && <p className="empty">Loading…</p>}
      {sessions?.length === 0 && <p className="empty">No sets logged yet.</p>}
      {sessions?.slice(0, shown).map((day) => (
        <section key={day.date} className="section">
          <h2 className="section-label">
            {fmtLongDate(day.date)} · {DAY_TITLE[day.dayKey]}
          </h2>
          <div className="group">
            {day.exercises.map((ex) => (
              <div key={ex.exercise} className="history-ex">
                <h3>{ex.exercise}</h3>
                <ol className="set-list">
                  {ex.sets.map((s) =>
                    editing?.set.id === s.id ? (
                      <li key={s.id} className="editing">
                        <SetForm
                          draft={editing.draft}
                          unit={s.unit}
                          unilateral={s.side !== 'both'}
                          submitLabel="Save"
                          onChange={(d) => setEditing({ set: s, draft: d })}
                          busy={busy}
                          onSubmit={() => run(save)}
                          onDelete={() => run(remove)}
                          onCancel={() => setEditing(null)}
                        />
                      </li>
                    ) : (
                      <li key={s.id}>
                        <button type="button" className="set-row" onClick={() => setEditing({ set: s, draft: toDraft(s) })}>
                          <span className="set-no">{s.side === 'both' ? s.setNumber : `${s.side === 'left' ? 'L' : 'R'}${s.setNumber}`}</span>
                          <span className="set-main">{fmtSet({ ...s, side: 'both' })}</span>
                          <span className="set-meta">
                            {s.rir !== undefined ? `RIR ${s.rir}` : ''} {s.note ?? ''}
                          </span>
                        </button>
                      </li>
                    ),
                  )}
                </ol>
              </div>
            ))}
          </div>
        </section>
      ))}
      {sessions && sessions.length > shown && (
        <button type="button" className="secondary more-btn" onClick={() => setShown(shown + PAGE)}>
          Show older sessions
        </button>
      )}
    </div>
  );
}
