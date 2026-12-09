import type { WatchActivity } from '../../watch/domain/activity';
import { fmtCalories, fmtHeartRate, fmtWatchDuration } from '../format';
import type { WatchRange } from '../../watch/application/ports';
import { ArrowUpRightIcon } from '../shared/icons';
import garminTag from './garmin-tag.png';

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
        <span>
          Ver en Garmin Connect
          <span className="visually-hidden"> (se abre en otra pestaña)</span>
        </span>
        <ArrowUpRightIcon size={18} />
      </a>
    </div>
  );
}

/** The strength activities of `date` in a shared answer; nothing while loading, for anyone else, or with none. */
export function WatchActivityCards({ range, date }: { range: WatchRange | undefined; date: string }) {
  if (range?.status !== 'ok') return null;
  const activities = range.byDay[date] ?? [];
  if (activities.length === 0) return null;
  return (
    <section className="section" aria-label="Garmin">
      <h2 className="section-label">
        {/* Garmin's official tag, only scaled (never recolored or cropped), shown only where Garmin data is. */}
        <img className="watch-tag" src={garminTag} alt="Garmin" width={52} height={18} />
      </h2>
      {activities.map((a) => (
        <ActivityCard key={a.id} activity={a} />
      ))}
    </section>
  );
}

/** Said once per screen, and only when Garmin refused the key; every other failure stays quiet. */
export function WatchKeyNote({ range }: { range: WatchRange | undefined }) {
  if (range?.status !== 'error' || range.reason !== 'key_rejected') return null;
  return (
    <section className="section" aria-label="Garmin">
      <p className="section-note">Garmin rechazó la clave. Puede haber vencido: creá una nueva en Garmin Connect y actualizala en Supabase.</p>
    </section>
  );
}
