import type { WatchActivity } from '../domain/activity';

/** What the watch has for a span of days. `disabled` is the normal answer for everyone but the owner. */
export type WatchRange =
  | { status: 'disabled' }
  /** strength activities by local day ("YYYY-MM-DD"); days without any are absent */
  | { status: 'ok'; byDay: Record<string, WatchActivity[]> }
  | { status: 'error'; reason: 'key_rejected' | 'unavailable' };

export interface WatchActivities {
  /** `from` and `to` are local "YYYY-MM-DD", inclusive, at most 92 days apart. Never rejects. */
  forRange(from: string, to: string): Promise<WatchRange>;
}
