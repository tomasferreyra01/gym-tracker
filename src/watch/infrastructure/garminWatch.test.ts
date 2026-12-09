import { describe, expect, it, vi } from 'vitest';
import { createGarminWatchActivities, toWatchDay } from './garminWatch';

const entry = (over: Record<string, unknown> = {}) => ({
  activityId: 1001,
  activityName: 'Fuerza',
  typeKey: 'strength_training',
  startTimeLocal: '2026-12-01 18:30:00',
  duration: 3600,
  calories: 500,
  averageHR: 110,
  maxHR: 150,
  ...over,
});

describe('toWatchDay', () => {
  it('maps an enabled answer, keeping only strength of that day', () => {
    const day = toWatchDay({ enabled: true, activities: [entry(), entry({ activityId: 1002, typeKey: 'running' }), entry({ activityId: 1003, startTimeLocal: '2026-12-02 09:00:00' })] }, '2026-12-01');
    expect(day).toEqual({ status: 'ok', activities: [expect.objectContaining({ id: '1001', durationSec: 3600 })] });
  });
  it('is disabled when the function says so, or answers something unexpected', () => {
    expect(toWatchDay({ enabled: false }, '2026-12-01')).toEqual({ status: 'disabled' });
    expect(toWatchDay(null, '2026-12-01')).toEqual({ status: 'disabled' });
    expect(toWatchDay('x', '2026-12-01')).toEqual({ status: 'disabled' });
  });
  it('maps function errors', () => {
    expect(toWatchDay({ enabled: true, error: 'key_rejected' }, 'd')).toEqual({ status: 'error', reason: 'key_rejected' });
    expect(toWatchDay({ enabled: true, error: 'unavailable' }, 'd')).toEqual({ status: 'error', reason: 'unavailable' });
    expect(toWatchDay({ enabled: true }, 'd')).toEqual({ status: 'error', reason: 'unavailable' });
  });
});

describe('createGarminWatchActivities', () => {
  const adapter = (invoke: () => Promise<{ data: unknown; error: unknown }>, signedIn = true) => ({
    invoke: vi.fn(invoke),
    port: createGarminWatchActivities({ invoke }, () => signedIn),
  });

  it('does not call the function while signed out', async () => {
    const invoke = vi.fn();
    const port = createGarminWatchActivities({ invoke }, () => false);
    expect(await port.forDay('2026-12-01')).toEqual({ status: 'disabled' });
    expect(invoke).not.toHaveBeenCalled();
  });
  it('passes the date and maps the answer', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: { enabled: true, activities: [entry()] }, error: null });
    const day = await createGarminWatchActivities({ invoke }, () => true).forDay('2026-12-01');
    expect(invoke).toHaveBeenCalledWith('garmin', { body: { date: '2026-12-01' } });
    expect(day.status).toBe('ok');
  });
  it('treats a 404 (not deployed) as disabled', async () => {
    const { port } = adapter(() => Promise.resolve({ data: null, error: { context: { status: 404 } } }));
    expect(await port.forDay('2026-12-01')).toEqual({ status: 'disabled' });
  });
  it('maps other errors and thrown failures to unavailable', async () => {
    const http = adapter(() => Promise.resolve({ data: null, error: { context: { status: 500 } } }));
    expect(await http.port.forDay('d')).toEqual({ status: 'error', reason: 'unavailable' });
    const offline = adapter(() => Promise.reject(new Error('offline')));
    expect(await offline.port.forDay('d')).toEqual({ status: 'error', reason: 'unavailable' });
  });
});
