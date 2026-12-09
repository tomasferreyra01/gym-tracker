import { strengthOnDay } from '../domain/activity';
import type { WatchActivities, WatchDay } from '../application/ports';

/** What the `garmin` Edge Function answers (200). */
interface FunctionBody {
  enabled?: boolean;
  activities?: unknown;
  error?: string;
}

/** Pure: the function's answer for `date` as a WatchDay. The strength and date filters are applied again here. */
export function toWatchDay(body: unknown, date: string): WatchDay {
  const b = (typeof body === 'object' && body !== null ? body : {}) as FunctionBody;
  if (b.enabled !== true) return { status: 'disabled' };
  if (b.error === 'key_rejected') return { status: 'error', reason: 'key_rejected' };
  if (b.error || !Array.isArray(b.activities)) return { status: 'error', reason: 'unavailable' };
  return { status: 'ok', activities: strengthOnDay(b.activities, date) };
}

/** The slice of `SupabaseClient['functions']` this adapter uses, so tests can stand in for it. */
export interface FunctionsClient {
  invoke(name: string, options: { body: { date: string } }): Promise<{ data: unknown; error: unknown }>;
}

/** An invoke failure: a function that is not deployed yet (404) is "off", anything else is unavailable. */
function failure(error: unknown): WatchDay {
  const status = (error as { context?: { status?: number } } | null)?.context?.status;
  return status === 404 ? { status: 'disabled' } : { status: 'error', reason: 'unavailable' };
}

/** Reads the owner's watch activities through the `garmin` Edge Function; only asks while signed in. */
export function createGarminWatchActivities(functions: FunctionsClient, isSignedIn: () => boolean): WatchActivities {
  return {
    async forDay(date) {
      if (!isSignedIn()) return { status: 'disabled' };
      try {
        const { data, error } = await functions.invoke('garmin', { body: { date } });
        return error ? failure(error) : toWatchDay(data, date);
      } catch {
        return { status: 'error', reason: 'unavailable' };
      }
    },
  };
}

/** Stand-in when the build has no Supabase project. */
export const disabledWatchActivities: WatchActivities = { forDay: () => Promise.resolve({ status: 'disabled' }) };
