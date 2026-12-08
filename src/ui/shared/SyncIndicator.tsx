import type { SyncStatus } from '../../workout/application/syncService';

export type SyncBadge = 'ok' | 'pending' | 'syncing' | 'error';

/** Collapses the sync status into what the user needs at a glance; null when sync is not set up. */
export function syncBadge(status: SyncStatus): SyncBadge | null {
  if (status.phase === 'disabled') return null;
  if (status.phase === 'syncing') return 'syncing';
  if (status.phase === 'error') return 'error';
  return status.pending > 0 ? 'pending' : 'ok';
}

const LABELS: Record<SyncBadge, string> = {
  ok: 'Sincronizado',
  pending: 'Cambios esperando para sincronizarse',
  syncing: 'Sincronizando',
  error: 'Error de sincronización',
};

/** A permanent error pauses automatic syncs: say so, since nothing will retry by itself. */
const STOPPED_LABEL = 'Sincronización en pausa: abrí Ajustes para arreglarla';

/** Small coloured dot; the text is exposed to assistive tech and as a tooltip. */
export function SyncIndicator({ status }: { status: SyncStatus }) {
  const badge = syncBadge(status);
  if (!badge) return null;
  const label = badge === 'error' && status.stopped ? STOPPED_LABEL : LABELS[badge];
  return <span className={`sync-dot ${badge}`} role="status" aria-label={label} title={label} />;
}
