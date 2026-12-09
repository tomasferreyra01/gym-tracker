import type { WatchActivity } from '../domain/activity';

/** What the watch has for one day. `disabled` is the normal answer for everyone but the owner. */
export type WatchDay =
  | { status: 'disabled' }
  | { status: 'ok'; activities: WatchActivity[] }
  | { status: 'error'; reason: 'key_rejected' | 'unavailable' };

export interface WatchActivities {
  /** `date` is a local "YYYY-MM-DD". Never rejects. */
  forDay(date: string): Promise<WatchDay>;
}
