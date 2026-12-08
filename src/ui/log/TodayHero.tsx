import { classifyTrend, sessionDurationMs, SESSION_IDLE_MS, type TodaySummary } from '../../workout/domain/dashboard';
import { fmtClock } from '../../workout/domain/restTimer';
import { fmtPercent, fmtVolume } from '../format';
import { CountUp } from '../shared/CountUp';
import { ProgressRing } from '../shared/ProgressRing';
import { TrendGlyph } from '../shared/TrendGlyph';
import { useNow } from '../shared/useNow';

const whole = (n: number) => String(Math.round(n));

/** Today at a glance: sets done against the plan, volume, session clock and records. */
export function TodayHero({ summary, active }: { summary: TodaySummary; active: boolean }) {
  const { setsDone, setsPlanned, progress, volumeKg, volumeChange, prCount, startedAt, lastSetAt } = summary;
  const unit = fmtVolume(volumeKg).unit;
  const trend = volumeChange === undefined ? undefined : classifyTrend(1, 1 + volumeChange);
  return (
    <section className="hero" aria-label="Hoy">
      <ProgressRing progress={progress} size={104} stroke={9} label={`${setsDone} de ${setsPlanned} series hechas`}>
        <span className="hero-ring-num">
          <CountUp value={setsDone} format={whole} />
        </span>
        <span className="hero-ring-sub">de {setsPlanned} series</span>
      </ProgressRing>
      <div className="hero-stats">
        <div className="hero-stat hero-volume">
          <span className="hero-label">Volumen</span>
          <span className="hero-value">
            <CountUp value={volumeKg} format={(kg) => (unit === 't' ? (kg / 1000).toFixed(1) : whole(kg))} />
            <small>{unit}</small>
          </span>
          {trend && volumeChange !== undefined && (
            <span className={`hero-delta trend-${trend}`}>
              <TrendGlyph trend={trend} size={14} />
              {trend === 'flat' ? 'Igual que la última vez' : `${fmtPercent(volumeChange)} vs. la última vez`}
            </span>
          )}
        </div>
        <div className="hero-row">
          {startedAt !== undefined && lastSetAt !== undefined && (
            <div className="hero-stat">
              <span className="hero-label">Tiempo</span>
              <span className="hero-value small">
                <SessionClock startedAt={startedAt} lastSetAt={lastSetAt} active={active} />
              </span>
            </div>
          )}
          <div className="hero-stat">
            <span className="hero-label">Récords</span>
            <span className={prCount > 0 ? 'hero-value small accent' : 'hero-value small'}>
              <CountUp value={prCount} format={whole} />
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * The only part of the Log tab that changes every second, kept in its own component so the tick
 * re-renders nothing else. It stops ticking while the tab or the app is hidden and once the
 * session has gone idle.
 */
function SessionClock({ startedAt, lastSetAt, active }: { startedAt: number; lastSetAt: number; active: boolean }) {
  const idle = Date.now() - lastSetAt >= SESSION_IDLE_MS;
  const now = useNow(active && !idle);
  // `now` is not refreshed while the clock is stopped, so an idle session is read at its cut-off.
  const at = idle ? lastSetAt + SESSION_IDLE_MS : Math.max(now, lastSetAt);
  return <span role="timer">{fmtClock(sessionDurationMs(startedAt, lastSetAt, at) ?? 0)}</span>;
}
