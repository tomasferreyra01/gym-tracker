import { useCallback, useEffect, useState } from 'react';
import { groupSessions, prSetIds, type SessionGroup } from '../../workout/domain/stats';
import type { DayKey } from '../../workout/domain/types';
import { fromLocalDate } from '../../workout/domain/dates';
import { SetList } from '../log/SetList';
import { sentenceCase } from '../format';
import { useServices } from '../services';

const PAGE = 20;

function fmtLongDate(date: string): string {
  return fromLocalDate(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** Container: sessions newest first; tapping a set opens the same edit form used on the Log tab. */
export function HistoryScreen({ active, dataVersion }: { active: boolean; dataVersion: number }) {
  const { ports, workout } = useServices();
  const [sessions, setSessions] = useState<SessionGroup[] | null>(null);
  const [titles, setTitles] = useState<Partial<Record<DayKey, string>>>({});
  const [prIds, setPrIds] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    const [sets, templates] = await Promise.all([ports.sets.listAll(), workout.getTemplates()]);
    setSessions(groupSessions(sets));
    setPrIds(prSetIds(sets));
    setTitles(Object.fromEntries(templates.map((t) => [t.dayKey, sentenceCase(t.title)])));
  }, [ports, workout]);
  // Reloads when the tab is shown again (sets logged meanwhile) and when sync changed local data.
  useEffect(() => {
    if (active) void load();
  }, [load, active, dataVersion]);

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
            {fmtLongDate(day.date)}
            {titles[day.dayKey] ? ` · ${titles[day.dayKey]}` : ''}
          </h2>
          <div className="group">
            {day.exercises.map((ex) => (
              <div key={ex.exercise} className="history-ex">
                <h3>{ex.exercise}</h3>
                <SetList sets={ex.sets} prIds={prIds} onChanged={() => void load()} />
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
