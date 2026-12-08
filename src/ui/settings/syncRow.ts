import type { SyncStatus } from '../../workout/application/syncService';
import { relativeTime } from '../format';

export interface SyncRowView {
  /** short status line: "Sincronizado · hace 2 min" */
  text: string;
  /** the phase alone, without the relative time, for the screen-reader live region */
  announce: string;
  /** the row cannot start a sync right now */
  disabled: boolean;
  /** shown with a leading mark so it is never conveyed by color alone */
  problem: boolean;
}

/** One line for the sync row in Settings: the state plus, when it helps, how long ago. */
export function syncRowView(status: SyncStatus, now: number): SyncRowView {
  switch (status.phase) {
    case 'disabled':
      return { text: 'Iniciá sesión para respaldar tu entrenamiento', announce: 'Iniciá sesión para respaldar tu entrenamiento', disabled: true, problem: false };
    case 'syncing':
      return { text: 'Sincronizando…', announce: 'Sincronizando', disabled: true, problem: false };
    case 'offline':
      return { text: 'Sin conexión · se sincroniza al volver', announce: 'Sin conexión', disabled: false, problem: false };
    case 'error':
      return {
        text: status.stopped ? 'En pausa · tocá para reintentar' : 'Error · tocá para reintentar',
        announce: status.stopped ? 'Sincronización en pausa' : 'Error de sincronización',
        disabled: false,
        problem: true,
      };
    case 'idle':
      if (status.lastSyncAt === undefined) return { text: 'Todavía no se sincronizó · tocá para sincronizar', announce: 'Todavía no se sincronizó', disabled: false, problem: false };
      if (status.pending > 0) return { text: 'Por sincronizar · tocá para sincronizar', announce: 'Por sincronizar', disabled: false, problem: false };
      return { text: `Sincronizado · ${relativeTime(status.lastSyncAt, now)}`, announce: 'Sincronizado', disabled: false, problem: false };
  }
}
