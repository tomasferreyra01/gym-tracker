import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { daysOf } from '../../workout/domain/schedule';
import type { DayKey, Routine, RoutineId, WeekSchedule } from '../../workout/domain/types';
import { DAY_SHORT, routineTitle } from '../format';

interface Props {
  label: string;
  /** in the order to show them */
  routines: Routine[];
  schedule: WeekSchedule;
  value: RoutineId | null;
  /** the weekday to highlight on the routine planned for it */
  today?: DayKey;
  /** wrap onto more lines instead of scrolling sideways */
  wrap?: boolean;
  onChange: (id: RoutineId) => void;
  /** extra chips after the routines */
  children?: ReactNode;
}

/**
 * One chip per routine, each with the weekdays it is planned on. A row of them scrolls sideways
 * (five titles do not fit a phone as equal segments) and keeps the selected chip in view.
 */
export function RoutineChips({ label, routines, schedule, value, today, wrap = false, onChange, children }: Props) {
  const row = useRef<HTMLDivElement>(null);
  const count = routines.length;
  useLayoutEffect(() => {
    const box = row.current;
    const chip = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    // Only the row itself is scrolled: scrollIntoView would also move the page.
    if (box && chip && !wrap) box.scrollLeft = chip.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2;
  }, [value, count, wrap]);

  return (
    <div ref={row} className={wrap ? 'routine-chips wrap' : 'routine-chips'} role="group" aria-label={label}>
      {routines.map((r) => {
        const days = daysOf(schedule, r.id);
        return (
          <button
            key={r.id}
            type="button"
            className={r.id === value ? 'chip routine-chip active' : 'chip routine-chip'}
            aria-pressed={r.id === value}
            onClick={() => onChange(r.id)}
          >
            {days.length > 0 && (
              <span className={today !== undefined && days.includes(today) ? 'routine-chip-day today' : 'routine-chip-day'}>
                {days.map((d) => DAY_SHORT[d]).join(' ')}
              </span>
            )}
            {routineTitle(r.title)}
          </button>
        );
      })}
      {children}
    </div>
  );
}
