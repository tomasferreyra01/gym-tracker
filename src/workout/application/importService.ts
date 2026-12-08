import type { PullResult, Ports } from './ports';
import { syncUrlProblem } from './syncUrl';
import { SyncError } from './ports';

/** Where a one-shot import reads from: the Google Sheet behind an Apps Script web app. */
export interface HistorySource {
  /** Every row, tombstones included, when no cursor is given. */
  pull(config: { url: string; token: string }, since?: string): Promise<PullResult>;
}

export interface ImportSummary {
  /** sets stored on this device and queued for upload */
  imported: number;
  /** sets not stored because the device already holds the same or a newer version */
  skipped: number;
  /** deleted sets in the Sheet that this device never had */
  tombstonesSkipped: number;
  /** Sheet rows that were not valid sets */
  invalid: number;
}

/**
 * One-shot import of the training history kept in a Google Sheet. The URL and token are used for
 * this call only and never stored. Imported sets are queued like any local write, so they upload to
 * the signed-in account through the normal sync (or on the first sign-in, when signed out).
 */
export function createImportService(ports: Pick<Ports, 'sets'>, source: HistorySource, requestSync: () => void) {
  return {
    async importFromSheet(config: { url: string; token: string }): Promise<ImportSummary> {
      const url = config.url.trim();
      const token = config.token.trim();
      const problem = syncUrlProblem(url);
      if (problem) throw new SyncError(problem, true);
      if (!token) throw new SyncError('Enter the token of your Apps Script', true);
      const { sets, dropped } = await source.pull({ url, token });
      const outcome = await ports.sets.importRecords(sets);
      if (outcome.written > 0) requestSync();
      return { imported: outcome.written, skipped: outcome.notNewer, tombstonesSkipped: outcome.tombstonesSkipped, invalid: dropped };
    },
  };
}

export type ImportService = ReturnType<typeof createImportService>;
