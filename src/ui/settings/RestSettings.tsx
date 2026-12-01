import { Segmented } from '../shared/Segmented';
import { REST_OPTIONS, restTimer, useRestTimer } from '../rest/restTimer';

/** The rest target used by the timer shown after each logged set. Kept on this device. */
export function RestSettings() {
  const { targetSeconds } = useRestTimer();
  return (
    <section className="section">
      <h2 className="section-label">Rest timer</h2>
      <div className="group rest-setting">
        <Segmented label="Rest target" options={REST_OPTIONS} value={targetSeconds} onChange={restTimer.setTarget} />
      </div>
      <p className="section-note">Starts after every logged set and pulses once when the target is reached. Stored on this device only.</p>
    </section>
  );
}
