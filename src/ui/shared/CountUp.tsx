import { useEffect, useRef } from 'react';
import { reducedMotion } from './motion';

const DURATION_MS = 600;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/**
 * A number that counts from its previous value to the new one. The frames are written straight to
 * the element, so nothing re-renders while it runs. Jumps at once under reduced motion or while
 * the element is not shown.
 */
export function CountUp({ value, format = String }: { value: number; format?: (n: number) => string }) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  const fmt = useRef(format);
  fmt.current = format;

  useEffect(() => {
    const node = el.current;
    const from = shown.current;
    if (!node || from === value) return;
    const paint = (n: number) => {
      shown.current = n;
      node.textContent = fmt.current(n);
    };
    if (reducedMotion() || node.getClientRects().length === 0 || typeof requestAnimationFrame !== 'function') {
      paint(value);
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const k = Math.min(1, (t - start) / DURATION_MS);
      paint(k === 1 ? value : from + (value - from) * easeOut(k));
      if (k < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return <span ref={el}>{format(shown.current)}</span>;
}
