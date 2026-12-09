import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { sessionStats, weekStrip, type StripDay } from '../../workout/domain/dashboard';
import { groupSessions, prSetIds, type SessionGroup } from '../../workout/domain/stats';
import { fromLocalDate } from '../../workout/domain/dates';
import { SetList } from '../log/SetList';
import { fmtDuration, fmtVolume, routineTitle } from '../format';
import { useToday } from '../useToday';
import { useServices } from '../services';
import { WatchActivityCards, WatchKeyNote } from '../watch/WatchActivityCard';
import { useWatchDays } from '../watch/useWatchDays';

const PAGE = 20;

function fmtLongDate(date: string): string {
  return fromLocalDate(date).toLocaleDateString('es-AR', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** Container: sessions newest first; tapping a set opens the same edit form used on the Log tab. */
export function HistoryScreen({ active, dataVersion }: { active: boolean; dataVersion: number }) {
  const { ports, workout } = useServices();
  const [sessions, setSessions] = useState<SessionGroup[] | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [prIds, setPrIds] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState(PAGE);
  const [trainedDays, setTrainedDays] = useState<StripDay[]>([]);
  const today = useToday();
  // One request for the span of the sessions shown; "Mostrar anteriores" only asks for what is new.
  const shownDates = useMemo(() => (sessions ?? []).slice(0, shown).map((d) => d.date), [sessions, shown]);
  const watchRange = useWatchDays(shownDates, active);

  const load = useCallback(async () => {
    const [sets, routines] = await Promise.all([ports.sets.listAll(), workout.getRoutines()]);
    setSessions(groupSessions(sets));
    setPrIds(prSetIds(sets));
    setTrainedDays(weekStrip(sets, today));
    setTitles(Object.fromEntries(routines.map((r) => [r.id, routineTitle(r.title)])));
  }, [ports, workout, today]);
  // Reloads when the tab is shown again (sets logged meanwhile) and when sync changed local data.
  useEffect(() => {
    if (active) void load();
  }, [load, active, dataVersion]);

  return (
    <div className="screen">
      <header className="screen-head">
        <h1>Historial</h1>
      </header>
      {sessions !== null && sessions.length > 0 && <WeekStrip days={trainedDays} />}
      {sessions === null && <p className="empty">Cargando…</p>}
      {sessions?.length === 0 && <p className="empty">Todavía no registraste series.</p>}
      <WatchKeyNote range={watchRange} />
      {sessions?.slice(0, shown).map((day) => (
        <Fragment key={day.date}>
          <section className="section">
            <div className="group session-card">
              <SessionHead day={day} title={titles[day.routineId]} prIds={prIds} />
              {day.exercises.map((ex) => (
                <div key={ex.exercise} className="history-ex">
                  <h3>{ex.exercise}</h3>
                  <SetList sets={ex.sets} prIds={prIds} onChanged={() => void load()} />
                </div>
              ))}
            </div>
          </section>
          <WatchActivityCards range={watchRange} date={day.date} />
        </Fragment>
      ))}
      {sessions && sessions.length > shown && (
        <button type="button" className="secondary more-btn" onClick={() => setShown(shown + PAGE)}>
          Mostrar sesiones anteriores
        </button>
      )}
    </div>
  );
}

const WEEKDAY = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];

/** The last seven days at a glance: a dot per trained day, today in the accent. */
function WeekStrip({ days }: { days: StripDay[] }) {
  const trained = days.filter((d) => d.trained).length;
  return (
    <div className="group week-strip" role="img" aria-label={`Entrenaste ${trained} de los últimos ${days.length} días`}>
      {days.map((d) => (
        <span key={d.date} className={`week-day${d.trained ? ' trained' : ''}${d.today ? ' today' : ''}`}>
          <span className="week-letter">{WEEKDAY[fromLocalDate(d.date).getDay()]}</span>
          <span className="week-dot" />
        </span>
      ))}
    </div>
  );
}

function SessionHead({ day, title, prIds }: { day: SessionGroup; title?: string; prIds: ReadonlySet<string> }) {
  const stats = sessionStats(day, prIds);
  const volume = fmtVolume(stats.volumeKg);
  return (
    <header className="session-head">
      <h2 className="session-title">{title ?? 'Sesión'}</h2>
      <p className="session-date">{fmtLongDate(day.date)}</p>
      <dl className="session-stats">
        {stats.durationMs !== undefined && (
          <div>
            <dt>Tiempo</dt>
            <dd>{fmtDuration(stats.durationMs)}</dd>
          </div>
        )}
        <div>
          <dt>Volumen</dt>
          <dd>
            {volume.value}
            <small>{volume.unit}</small>
          </dd>
        </div>
        <div>
          <dt>Series</dt>
          <dd>{stats.sets}</dd>
        </div>
        <div>
          <dt>Récords</dt>
          <dd className={stats.prCount > 0 ? 'accent' : undefined}>{stats.prCount}</dd>
        </div>
      </dl>
    </header>
  );
}
