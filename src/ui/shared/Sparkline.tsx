const W = 60;
const H = 20;
const PAD = 3;

/** A tiny trend line; the latest point is marked. Renders nothing for fewer than two values. */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const x = (i: number) => PAD + ((W - 2 * PAD) * i) / (values.length - 1);
  // A flat series sits in the middle instead of on the floor.
  const y = (v: number) => (span === 0 ? H / 2 : H - PAD - ((H - 2 * PAD) * (v - min)) / span);
  const last = values.length - 1;
  return (
    <svg className="spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <polyline fill="none" points={values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />
      <circle cx={x(last)} cy={y(values[last])} r={2.2} />
    </svg>
  );
}
