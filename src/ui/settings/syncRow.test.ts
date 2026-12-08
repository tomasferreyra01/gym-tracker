import { describe, expect, it } from 'vitest';
import type { SyncStatus } from '../../workout/application/syncService';
import { syncRowView } from './syncRow';

const now = Date.UTC(2026, 11, 8, 12, 0, 0);
const base: SyncStatus = { phase: 'idle', pending: 0, stopped: false, rejectedSets: 0, ignoredRows: 0, dataVersion: 0 };
const view = (patch: Partial<SyncStatus>) => syncRowView({ ...base, ...patch }, now);

describe('syncRowView', () => {
  it('shows how long ago the last sync was when everything is up to date', () => {
    expect(view({ lastSyncAt: now - 2 * 60_000 }).text).toBe('Sincronizado · hace 2 minutos');
    expect(view({ lastSyncAt: now - 10_000 }).text).toBe('Sincronizado · recién');
  });
  it('says so when it never synced', () => {
    const v = view({});
    expect(v.text).toBe('Todavía no se sincronizó · tocá para sincronizar');
    expect(v.disabled).toBe(false);
  });
  it('does not claim "synced" while sets are waiting', () => {
    expect(view({ lastSyncAt: now - 60_000, pending: 3 }).text).toBe('Por sincronizar · tocá para sincronizar');
  });
  it('blocks taps while syncing or when sync is not set up', () => {
    expect(view({ phase: 'syncing' })).toMatchObject({ text: 'Sincronizando…', disabled: true });
    expect(view({ phase: 'disabled' })).toMatchObject({ text: 'Iniciá sesión para respaldar tu entrenamiento', disabled: true });
  });
  it('announces the phase without the relative time', () => {
    expect(view({ lastSyncAt: now - 2 * 60_000 }).announce).toBe('Sincronizado');
    expect(view({ phase: 'syncing' }).announce).toBe('Sincronizando');
    expect(view({ phase: 'offline' }).announce).toBe('Sin conexión');
    expect(view({ phase: 'error' }).announce).toBe('Error de sincronización');
    expect(view({ phase: 'error', stopped: true }).announce).toBe('Sincronización en pausa');
  });
  it('explains offline', () => {
    expect(view({ phase: 'offline' })).toMatchObject({ text: 'Sin conexión · se sincroniza al volver', disabled: false });
  });
  it('distinguishes a retryable error from a paused one, both flagged as problems', () => {
    expect(view({ phase: 'error' })).toMatchObject({ text: 'Error · tocá para reintentar', problem: true, disabled: false });
    expect(view({ phase: 'error', stopped: true })).toMatchObject({ text: 'En pausa · tocá para reintentar', problem: true });
  });
});
