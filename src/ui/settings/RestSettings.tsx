import { Segmented } from '../shared/Segmented';
import { REST_OPTIONS, restTimer, useRestTimer } from '../rest/restTimer';

/** The rest target used by the timer shown after each logged set. Kept on this device. */
export function RestSettings() {
  const { targetSeconds } = useRestTimer();
  return (
    <section className="section">
      <h2 className="section-label">Temporizador de descanso</h2>
      <div className="group rest-setting">
        <Segmented label="Descanso objetivo" options={REST_OPTIONS} value={targetSeconds} onChange={restTimer.setTarget} />
      </div>
      <p className="section-note">Arranca después de cada serie registrada y pulsa una vez al llegar al objetivo. Se guarda solo en este dispositivo.</p>
    </section>
  );
}
