import type { ReactNode } from 'react';

interface Props {
  /** 0..1 */
  progress: number;
  size: number;
  stroke: number;
  label?: string;
  children?: ReactNode;
}

/** A ring that fills clockwise from the top; the arc eases to its new length (see styles.css). */
export function ProgressRing({ progress, size, stroke, label, children }: Props) {
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const shown = Math.min(1, Math.max(0, progress));
  return (
    <span className="ring" style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle className="ring-arc" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} strokeDasharray={length} strokeDashoffset={length * (1 - shown)} opacity={shown > 0 ? 1 : 0} />
      </svg>
      {children && <span className="ring-center">{children}</span>}
    </span>
  );
}
