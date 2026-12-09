import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WatchRange } from '../../watch/application/ports';
import type { WatchActivity } from '../../watch/domain/activity';
import { WatchActivityCards, WatchKeyNote } from './WatchActivityCard';

const act = (over: Partial<WatchActivity> = {}): WatchActivity => ({ id: '1001', name: 'Fuerza', start: '2026-12-01 18:30:00', durationSec: 5940, calories: 558, avgHr: 112, maxHr: 158, ...over });
const cards = (range: WatchRange | undefined, date = '2026-12-01') => renderToStaticMarkup(createElement(WatchActivityCards, { range, date }));
const note = (range: WatchRange | undefined) => renderToStaticMarkup(createElement(WatchKeyNote, { range }));

describe('WatchActivityCards', () => {
  it('renders nothing while loading, disabled, on error, or with no activity that day', () => {
    expect(cards(undefined)).toBe('');
    for (const r of [{ status: 'disabled' }, { status: 'error', reason: 'unavailable' }] as WatchRange[]) expect(cards(r)).not.toContain('alt="Garmin"');
    expect(cards({ status: 'disabled' })).toBe('');
    expect(cards({ status: 'error', reason: 'unavailable' })).toBe('');
    expect(cards({ status: 'error', reason: 'key_rejected' })).toBe('');
    expect(cards({ status: 'ok', byDay: { '2026-12-02': [act()] } })).toBe('');
  });

  it('shows the header, the rows and a link that says it opens a new tab', () => {
    const html = cards({ status: 'ok', byDay: { '2026-12-01': [act()] } });
    expect(html).toContain('alt="Garmin"');
    expect(html).toContain('Fuerza');
    expect(html).toContain('18:30');
    for (const text of ['Duración', '1 h 39 min', 'Calorías', '558 kcal', 'FC media', '112 ppm', 'FC máxima', '158 ppm']) expect(html).toContain(text);
    expect(html).toContain('href="https://connect.garmin.com/modern/activity/1001"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('se abre en otra pestaña');
  });

  it('omits the rows whose value is missing', () => {
    const html = cards({ status: 'ok', byDay: { '2026-12-01': [act({ calories: undefined, maxHr: undefined })] } });
    expect(html).not.toContain('Calorías');
    expect(html).not.toContain('FC máxima');
    expect(html).toContain('FC media');
  });

  it('renders one card per activity, in the order given (start order)', () => {
    const html = cards({ status: 'ok', byDay: { '2026-12-01': [act({ id: '1', start: '2026-12-01 07:00:00' }), act({ id: '2', start: '2026-12-01 20:15:00' })] } });
    expect(html.indexOf('07:00')).toBeGreaterThan(-1);
    expect(html.indexOf('07:00')).toBeLessThan(html.indexOf('20:15'));
  });
});

describe('WatchKeyNote', () => {
  it('says so only when the key was rejected', () => {
    expect(note({ status: 'error', reason: 'key_rejected' })).toContain('Garmin rechazó la clave');
    expect(note({ status: 'error', reason: 'unavailable' })).toBe('');
    expect(note({ status: 'disabled' })).toBe('');
    expect(note(undefined)).toBe('');
  });
});
