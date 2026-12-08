import { useEffect, useRef, useState } from 'react';
import { fmtClock, restState } from '../../workout/domain/restTimer';
import { TimerIcon } from '../shared/icons';
import { animateOnce, SPRING } from '../shared/motion';
import { Segmented } from '../shared/Segmented';
import { useNow } from '../shared/useNow';
import { REST_OPTIONS, restTimer, useRestTimer } from './restTimer';

/** Floating pill above the tab bar: time rested since the last set, on every tab. */
export function RestTimerPill() {
  const { startedAt, targetSeconds } = useRestTimer();
  if (startedAt === null) return null;
  return <RunningPill startedAt={startedAt} targetSeconds={targetSeconds} />;
}

function RunningPill({ startedAt, targetSeconds }: { startedAt: number; targetSeconds: number }) {
  const now = useNow(true);
  const [open, setOpen] = useState(false);
  const pill = useRef<HTMLDivElement>(null);
  const { elapsedMs, progress, reached, stale } = restState(startedAt, targetSeconds, now);

  useEffect(() => {
    if (stale) restTimer.dismiss();
  }, [stale]);

  // One pulse (and a buzz where the device has one) at the moment the target is reached while the
  // pill is on screen. A rest that was already over when the app came back does not pulse.
  const seen = useRef({ startedAt, targetSeconds, reached });
  useEffect(() => {
    const before = seen.current;
    seen.current = { startedAt, targetSeconds, reached };
    if (!reached || before.reached || before.startedAt !== startedAt || before.targetSeconds !== targetSeconds) return;
    animateOnce(pill.current, [{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }, { transform: 'scale(1)' }], { duration: 520, easing: SPRING });
    // Browsers refuse to vibrate before the first tap (after a reload, say) and log an error for trying.
    if (navigator.userActivation?.hasBeenActive === false) return;
    try {
      navigator.vibrate?.(200);
    } catch {
      // no vibration on this device
    }
  }, [reached, startedAt, targetSeconds]);

  if (stale) return null;
  return (
    <div ref={pill} className={`rest${reached ? ' reached' : ''}${open ? ' open' : ''}`}>
      {open && (
        <div className="rest-options">
          <Segmented small label="Descanso objetivo" options={REST_OPTIONS} value={targetSeconds} onChange={restTimer.setTarget} />
          <div className="rest-actions">
            <button type="button" className="chip" onClick={() => restTimer.start()}>
              Reiniciar
            </button>
            <button type="button" className="chip" onClick={restTimer.dismiss}>
              Cerrar
            </button>
          </div>
        </div>
      )}
      <button type="button" className="rest-main" aria-expanded={open} aria-label={`Temporizador de descanso: ${fmtClock(elapsedMs)} de ${fmtClock(targetSeconds * 1000)}. Opciones`} onClick={() => setOpen(!open)}>
        <TimerIcon size={18} />
        <span className="rest-time" role="timer">
          {fmtClock(elapsedMs)}
        </span>
        <span className="rest-target">{reached ? 'Listo' : `/ ${fmtClock(targetSeconds * 1000)}`}</span>
      </button>
      <span className="rest-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </span>
    </div>
  );
}
