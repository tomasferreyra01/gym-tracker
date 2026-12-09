import { strengthByDay } from '../domain/activity';
import type { WatchActivities, WatchRange } from '../application/ports';

/** What the `garmin` Edge Function answers (200). */
interface FunctionBody {
  enabled?: boolean;
  activities?: unknown;
  error?: string;
}

/** Pure: the function's answer for [from, to] as a WatchRange. The strength filter and the day grouping are applied again here. */
export function toWatchRange(body: unknown, from: string, to: string): WatchRange {
  const b = (typeof body === 'object' && body !== null ? body : {}) as FunctionBody;
  if (b.enabled !== true) return { status: 'disabled' };
  if (b.error === 'key_rejected') return { status: 'error', reason: 'key_rejected' };
  if (b.error || !Array.isArray(b.activities)) return { status: 'error', reason: 'unavailable' };
  return { status: 'ok', byDay: strengthByDay(b.activities, from, to) };
}

/** The slice of `SupabaseClient['functions']` this adapter uses, so tests can stand in for it. */
export interface FunctionsClient {
  invoke(name: string, options: { body: { from: string; to: string } }): Promise<{ data: unknown; error: unknown }>;
}

/** An invoke failure: a function that is not deployed yet (404) is "off", anything else is unavailable. */
function failure(error: unknown): WatchRange {
  const status = (error as { context?: { status?: number } } | null)?.context?.status;
  return status === 404 ? { status: 'disabled' } : { status: 'error', reason: 'unavailable' };
}

/** Reads the owner's watch activities through the `garmin` Edge Function; only asks while signed in. */
export function createGarminWatchActivities(functions: FunctionsClient, isSignedIn: () => boolean): WatchActivities {
  return {
    async forRange(from, to) {
      if (!isSignedIn()) return { status: 'disabled' };
      try {
        const { data, error } = await functions.invoke('garmin', { body: { from, to } });
        return error ? failure(error) : toWatchRange(data, from, to);
      } catch {
        return { status: 'error', reason: 'unavailable' };
      }
    },
  };
}

/** Stand-in when the build has no Supabase project. */
export const disabledWatchActivities: WatchActivities = { forRange: () => Promise.resolve({ status: 'disabled' }) };
