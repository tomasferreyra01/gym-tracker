import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

/** Dependency-free responsive SVG charts; colors come from CSS variables so dark/light just work. */

const W = 400;
const H = 200;
const M = { l: 40, r: 12, t: 12, b: 26 };

export interface Series {
  name: string;
  className: string;
  /** one value per label; null where the session has no value (the line skips it) */
  values: (number | null)[];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return ([1, 1.5, 2, 3, 4, 5, 8].find((step) => n <= step) ?? 10) * pow;
}

function fmtTick(n: number): string {
  return n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(+n.toFixed(1));
}

function Axes({ max, labels, xs }: { max: number; labels: string[]; xs: number[] }) {
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const last = labels.length - 1;
  const every = Math.ceil(labels.length / 5);
  // The newest label always shows; a regular tick too close to it is dropped so they never collide.
  const shown = (i: number) => i === last || (i % every === 0 && last - i >= every);
  const anchor = (i: number) => (last === 0 ? 'middle' : i === last ? 'end' : i === 0 ? 'start' : 'middle');
  return (
    <>
      {ticks.map((t) => {
        const y = M.t + (H - M.t - M.b) * (1 - t / max);
        return (
          <g key={t}>
            <line className="chart-grid" x1={M.l} x2={W - M.r} y1={y} y2={y} />
            <text className="chart-tick" x={M.l - 6} y={y + 4} textAnchor="end">
              {fmtTick(t)}
            </text>
          </g>
        );
      })}
      {labels.map((l, i) =>
        shown(i) ? (
          <text key={i} className="chart-tick" x={xs[i]} y={H - 7} textAnchor={anchor(i)}>
            {l}
          </text>
        ) : null,
      )}
    </>
  );
}

const fmtValue = (v: number) => String(+v.toFixed(1));

/**
 * Line chart with a scrubber: touching or dragging across it picks the nearest session and shows
 * its date and values in a tooltip, which stays until the next touch outside the chart.
 */
export function LineChart({ labels, series, ariaLabel, unit }: { labels: string[]; series: Series[]; ariaLabel: string; unit?: string }) {
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const max = niceMax(Math.max(...all, 0) * 1.05);
  const n = labels.length;
  const xs = labels.map((_, i) => (n === 1 ? (M.l + W - M.r) / 2 : M.l + ((W - M.l - M.r) * i) / (n - 1)));
  const y = (v: number) => M.t + (H - M.t - M.b) * (1 - v / max);
  // Lines draw themselves left to right the first time the chart is shown, then stay put.
  const [drawn, setDrawn] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked !== null && picked < n ? picked : null;

  const pick = (e: ReactPointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = ((e.clientX - box.left) / box.width) * W;
    setPicked(xs.reduce((best, cx, i) => (Math.abs(cx - x) < Math.abs(xs[best] - x) ? i : best), 0));
  };

  useEffect(() => {
    if (picked === null) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setPicked(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [picked]);

  return (
    <div ref={wrap} className="chart-wrap">
      <svg
        className={drawn ? 'chart scrub' : 'chart scrub drawing'}
        onAnimationEnd={(e) => e.animationName === 'dot-in' && setDrawn(true)}
        onPointerDown={pick}
        onPointerMove={(e) => (e.pointerType === 'mouse' && e.buttons === 0 ? undefined : pick(e))}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={ariaLabel}
      >
        <Axes max={max} labels={labels} xs={xs} />
        {at !== null && <line className="chart-guide" x1={xs[at]} x2={xs[at]} y1={M.t} y2={H - M.b} />}
        {series.map((s) => {
          const points = s.values.flatMap((v, i) => (v === null ? [] : [{ x: xs[i], y: y(v) }]));
          const last = points[points.length - 1];
          const value = at === null ? null : s.values[at];
          return (
            <g key={s.name} className={s.className}>
              <polyline className="chart-line" fill="none" pathLength={1} points={points.map((p) => `${p.x},${p.y}`).join(' ')} />
              {/* Only the latest point is marked; a dot per session turns a thin line into noise. */}
              {last && <circle className="chart-dot" cx={last.x} cy={last.y} r={3} />}
              {at !== null && value !== null && <circle className="chart-dot picked" cx={xs[at]} cy={y(value)} r={4} />}
            </g>
          );
        })}
      </svg>
      {at !== null && (
        // Beside the guide line, on the side with more room, so it never covers the picked points.
        <div className={xs[at] > W / 2 ? 'chart-tip before' : 'chart-tip'} role="status" style={{ left: `${(xs[at] / W) * 100}%` }}>
          <span className="chart-tip-date">{labels[at]}</span>
          {[...series].reverse().map((s) => {
            const value = s.values[at];
            return value === null ? null : (
              <span key={s.name} className={`chart-tip-row ${s.className}`}>
                <span className="chart-tip-name">{s.name}</span>
                <span className="chart-tip-value">
                  {fmtValue(value)}
                  {unit ? ` ${unit}` : ''}
                </span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function BarChart({ labels, values, ariaLabel }: { labels: string[]; values: number[]; ariaLabel: string }) {
  const max = niceMax(Math.max(...values, 0) * 1.05);
  const n = labels.length;
  const slot = (W - M.l - M.r) / n;
  const bw = Math.min(20, slot * 0.6);
  const xs = labels.map((_, i) => M.l + slot * i + slot / 2);
  const [drawn, setDrawn] = useState(false); // bars grow once, the first time the chart is shown
  return (
    <svg className={drawn ? 'chart' : 'chart drawing'} onAnimationEnd={() => setDrawn(true)} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
      <Axes max={max} labels={labels} xs={xs} />
      {values.map((v, i) => {
        const h = (H - M.t - M.b) * (v / max);
        return <rect key={i} className={i === n - 1 ? 'chart-bar current' : 'chart-bar'} x={xs[i] - bw / 2} y={H - M.b - h} width={bw} height={h} rx={2} />;
      })}
    </svg>
  );
}
