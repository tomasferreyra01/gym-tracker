import type { WatchActivity } from '../../watch/domain/activity';
import { fmtCalories, fmtHeartRate, fmtWatchDuration } from '../format';
import { useWatchDay } from './useWatchDay';

/** Kept in one place: the web address pattern of an activity in Garmin Connect is not verified yet. */
export const garminActivityUrl = (id: string) => `https://connect.garmin.com/modern/activity/${id}`;

/** "18:30" out of "2026-12-01 18:30:00". */
const startTime = (start: string) => start.slice(11, 16);

function ActivityCard({ activity }: { activity: WatchActivity }) {
  const rows: [string, string][] = [['Duración', fmtWatchDuration(activity.durationSec)]];
  if (activity.calories !== undefined) rows.push(['Calorías', fmtCalories(activity.calories)]);
  if (activity.avgHr !== undefined) rows.push(['FC media', fmtHeartRate(activity.avgHr)]);
  if (activity.maxHr !== undefined) rows.push(['FC máxima', fmtHeartRate(activity.maxHr)]);
  return (
    <div className="group watch-card">
      <header className="watch-head">
        <h3>{activity.name}</h3>
        <span>{startTime(activity.start)}</span>
      </header>
      <dl className="kv-list">
        {rows.map(([label, value]) => (
          <div key={label} className="kv">
            <dt>{label}</dt>
            <dd className="kv-value">{value}</dd>
          </div>
        ))}
      </dl>
      <a className="watch-link" href={garminActivityUrl(activity.id)} target="_blank" rel="noopener noreferrer">
        Ver en Garmin Connect
      </a>
    </div>
  );
}

/**
 * The owner's strength activities of `date`, as read by the watch. Renders nothing while loading,
 * for anyone else, with no activity or when Garmin is unreachable; only a rejected key is said out loud.
 */
export function WatchActivityCards({ date, active }: { date: string; active: boolean }) {
  const day = useWatchDay(date, active);
  if (!day || day.status === 'disabled') return null;
  if (day.status === 'error') {
    return day.reason === 'key_rejected' ? (
      <section className="section" aria-label="Garmin">
        <p className="section-note">Garmin rechazó la clave. Puede haber vencido: creá una nueva en Garmin Connect y actualizala en Supabase.</p>
      </section>
    ) : null;
  }
  if (day.activities.length === 0) return null;
  return (
    <section className="section" aria-label="Garmin">
      <h2 className="section-label">Garmin</h2>
      {day.activities.map((a) => (
        <ActivityCard key={a.id} activity={a} />
      ))}
    </section>
  );
}
