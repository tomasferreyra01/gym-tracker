import { describe, expect, it, vi } from 'vitest';
import { createGarminWatchActivities, toWatchRange } from './garminWatch';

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

describe('toWatchRange', () => {
  it('maps an enabled answer, keeping only strength inside the range, by day', () => {
    const range = toWatchRange(
      { enabled: true, activities: [entry(), entry({ activityId: 1002, typeKey: 'running' }), entry({ activityId: 1003, startTimeLocal: '2026-12-02 09:00:00' }), entry({ activityId: 1004, startTimeLocal: '2026-12-09 09:00:00' })] },
      '2026-12-01',
      '2026-12-02',
    );
    expect(range).toEqual({
      status: 'ok',
      byDay: { '2026-12-01': [expect.objectContaining({ id: '1001', durationSec: 3600 })], '2026-12-02': [expect.objectContaining({ id: '1003' })] },
    });
  });
  it('is disabled when the function says so, or answers something unexpected', () => {
    expect(toWatchRange({ enabled: false }, 'a', 'b')).toEqual({ status: 'disabled' });
    expect(toWatchRange(null, 'a', 'b')).toEqual({ status: 'disabled' });
    expect(toWatchRange('x', 'a', 'b')).toEqual({ status: 'disabled' });
  });
  it('maps function errors', () => {
    expect(toWatchRange({ enabled: true, error: 'key_rejected' }, 'a', 'b')).toEqual({ status: 'error', reason: 'key_rejected' });
    expect(toWatchRange({ enabled: true, error: 'unavailable' }, 'a', 'b')).toEqual({ status: 'error', reason: 'unavailable' });
    expect(toWatchRange({ enabled: true }, 'a', 'b')).toEqual({ status: 'error', reason: 'unavailable' });
  });
});

describe('createGarminWatchActivities', () => {
  const port = (invoke: () => Promise<{ data: unknown; error: unknown }>) => createGarminWatchActivities({ invoke }, () => true);

  it('does not call the function while signed out', async () => {
    const invoke = vi.fn();
    expect(await createGarminWatchActivities({ invoke }, () => false).forRange('2026-12-01', '2026-12-02')).toEqual({ status: 'disabled' });
    expect(invoke).not.toHaveBeenCalled();
  });
  it('passes the range and maps the answer', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: { enabled: true, activities: [entry()] }, error: null });
    const range = await createGarminWatchActivities({ invoke }, () => true).forRange('2026-12-01', '2026-12-01');
    expect(invoke).toHaveBeenCalledWith('garmin', { body: { from: '2026-12-01', to: '2026-12-01' } });
    expect(range.status).toBe('ok');
  });
  it('treats a 404 (not deployed) as disabled', async () => {
    expect(await port(() => Promise.resolve({ data: null, error: { context: { status: 404 } } })).forRange('a', 'b')).toEqual({ status: 'disabled' });
  });
  it('maps other errors and thrown failures to unavailable', async () => {
    expect(await port(() => Promise.resolve({ data: null, error: { context: { status: 500 } } })).forRange('a', 'b')).toEqual({ status: 'error', reason: 'unavailable' });
    expect(await port(() => Promise.reject(new Error('offline'))).forRange('a', 'b')).toEqual({ status: 'error', reason: 'unavailable' });
  });
});
