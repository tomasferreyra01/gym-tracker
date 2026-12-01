/** Dependency-free responsive SVG charts; colors come from CSS variables so dark/light just work. */

const W = 400;
const H = 200;
const M = { l: 40, r: 12, t: 12, b: 26 };

export interface Series {
  name: string;
  className: string;
  values: number[];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

function fmtTick(n: number): string {
  return n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(+n.toFixed(1));
}

function Axes({ max, labels, xs }: { max: number; labels: string[]; xs: number[] }) {
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const every = Math.ceil(labels.length / 5);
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
        i % every === 0 || i === labels.length - 1 ? (
          <text key={i} className="chart-tick" x={xs[i]} y={H - 7} textAnchor="middle">
            {l}
          </text>
        ) : null,
      )}
    </>
  );
}

export function LineChart({ labels, series, ariaLabel }: { labels: string[]; series: Series[]; ariaLabel: string }) {
  const all = series.flatMap((s) => s.values);
  const max = niceMax(Math.max(...all, 0) * 1.05);
  const n = labels.length;
  const xs = labels.map((_, i) => (n === 1 ? (M.l + W - M.r) / 2 : M.l + ((W - M.l - M.r) * i) / (n - 1)));
  const y = (v: number) => M.t + (H - M.t - M.b) * (1 - v / max);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
      <Axes max={max} labels={labels} xs={xs} />
      {series.map((s) => (
        <g key={s.name} className={s.className}>
          <polyline className="chart-line" fill="none" points={s.values.map((v, i) => `${xs[i]},${y(v)}`).join(' ')} />
          {s.values.map((v, i) => (
            <circle key={i} className="chart-dot" cx={xs[i]} cy={y(v)} r={3.5} />
          ))}
        </g>
      ))}
    </svg>
  );
}

export function BarChart({ labels, values, ariaLabel }: { labels: string[]; values: number[]; ariaLabel: string }) {
  const max = niceMax(Math.max(...values, 0) * 1.05);
  const n = labels.length;
  const slot = (W - M.l - M.r) / n;
  const bw = Math.min(28, slot * 0.7);
  const xs = labels.map((_, i) => M.l + slot * i + slot / 2);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
      <Axes max={max} labels={labels} xs={xs} />
      {values.map((v, i) => {
        const h = (H - M.t - M.b) * (v / max);
        return <rect key={i} className="chart-bar" x={xs[i] - bw / 2} y={H - M.b - h} width={bw} height={h} rx={3} />;
      })}
    </svg>
  );
}
