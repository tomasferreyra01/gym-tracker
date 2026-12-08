import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Routine, RoutineId } from '../../workout/domain/types';
import { routineTitle } from '../format';
import { CheckIcon } from './icons';

interface Props {
  label: string;
  /** in the order to show them */
  routines: Routine[];
  /** the weekly order: a routine in it carries its position */
  order?: readonly RoutineId[];
  /** routines done this week: marked with a check instead of their position */
  done?: ReadonlySet<RoutineId>;
  /** the routine to do next: marked "Up next" */
  suggested?: RoutineId | null;
  value: RoutineId | null;
  /** wrap onto more lines instead of scrolling sideways */
  wrap?: boolean;
  onChange: (id: RoutineId) => void;
  /** extra chips after the routines */
  children?: ReactNode;
}

/**
 * One chip per routine, each with where it stands in the week: done, up next, or its position in
 * the weekly order. A row of them scrolls sideways (five titles do not fit a phone as equal
 * segments) and keeps the selected chip in view.
 */
export function RoutineChips({ label, routines, order = [], done, suggested, value, wrap = false, onChange, children }: Props) {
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
      {routines.map((r) => (
        <button
          key={r.id}
          type="button"
          className={r.id === value ? 'chip routine-chip active' : 'chip routine-chip'}
          aria-pressed={r.id === value}
          onClick={() => onChange(r.id)}
        >
          <Mark position={order.indexOf(r.id) + 1} done={done?.has(r.id) ?? false} next={r.id === suggested} />
          {routineTitle(r.title)}
        </button>
      ))}
      {children}
    </div>
  );
}

function Mark({ position, done, next }: { position: number; done: boolean; next: boolean }) {
  if (done)
    return (
      <span className="routine-chip-mark done">
        <CheckIcon size={11} />
        Hecha
      </span>
    );
  if (next) return <span className="routine-chip-mark next">Próxima</span>;
  // A routine outside the weekly order has no place in the week to show.
  return position > 0 ? <span className="routine-chip-mark">{position}</span> : null;
}
