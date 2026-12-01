import { useEffect, useMemo, useState } from 'react';
import { exerciseRecords, exerciseSeries, exercisesByUsage, weeklyVolume } from '../../workout/domain/stats';
import type { SetEntry, Unit } from '../../workout/domain/types';
import { buildCatalog } from '../../workout/domain/catalog';
import { kgToLb } from '../../workout/domain/units';
import { fmtDate, fmtNum } from '../format';
import { useServices } from '../services';
import { ExercisePicker } from '../shared/ExercisePicker';
import { Segmented } from '../shared/Segmented';
import { BarChart, LineChart } from './charts';

const UNITS = [
  { value: 'kg' as const, label: 'kg' },
  { value: 'lb' as const, label: 'lb' },
];
const SCOPES = [
  { value: 'exercise' as const, label: 'This exercise' },
  { value: 'all' as const, label: 'All exercises' },
];

/** Container: loads every set once, derives all series/records with the domain stats functions. */
export default function ProgressScreen() {
  const { ports } = useServices();
  const [sets, setSets] = useState<SetEntry[] | null>(null);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [exercise, setExercise] = useState<string | undefined>();
  const [picking, setPicking] = useState(false);
  const [unit, setUnit] = useState<Unit>('kg');
  const [scope, setScope] = useState<'exercise' | 'all'>('exercise');

  useEffect(() => {
    void Promise.all([ports.sets.listAll(), ports.templates.list()]).then(([all, templates]) => {
      setSets(all);
      setCatalog(buildCatalog(templates, all));
      setExercise(exercisesByUsage(all)[0]);
    });
  }, [ports]);

  const conv = (kg: number) => (unit === 'kg' ? kg : kgToLb(kg));
  const series = useMemo(() => (sets && exercise ? exerciseSeries(sets, exercise) : []), [sets, exercise]);
  const records = useMemo(() => (sets && exercise ? exerciseRecords(sets, exercise) : undefined), [sets, exercise]);
  const volume = useMemo(
    () => (sets ? weeklyVolume(sets, scope === 'exercise' ? exercise : undefined).slice(-12) : []),
    [sets, exercise, scope],
  );

  if (!sets) return <p className="muted pad">Loading…</p>;
  if (!exercise) {
    return (
      <div className="screen">
        <header className="screen-head">
          <h1>Progress</h1>
        </header>
        <p className="muted">Log a few sets and your charts will show up here.</p>
      </div>
    );
  }

  const u = unit;
  return (
    <div className="screen">
      <header className="screen-head">
        <h1>Progress</h1>
        <button type="button" className="exercise-pick" onClick={() => setPicking(true)}>
          <span>{exercise}</span>
          <span className="muted" aria-hidden="true">
            Change ▾
          </span>
        </button>
        <Segmented small label="Unit" options={UNITS} value={unit} onChange={setUnit} />
      </header>

      <section className="card">
        <h2>Strength over time</h2>
        <div className="legend">
          <span className="legend-item s1">Top weight ({u})</span>
          <span className="legend-item s2">Est. 1RM ({u})</span>
        </div>
        <LineChart
          ariaLabel={`Top weight and estimated 1RM per session for ${exercise}`}
          labels={series.map((s) => fmtDate(s.date))}
          series={[
            { name: 'Top weight', className: 'series-1', values: series.map((s) => conv(s.topWeightKg)) },
            { name: 'e1RM', className: 'series-2', values: series.map((s) => conv(s.e1rmKg)) },
          ]}
        />
      </section>

      <section className="card">
        <h2>Records</h2>
        <dl className="records">
          {records?.bestE1rm && (
            <>
              <dt>Best est. 1RM</dt>
              <dd>
                {fmtNum(+conv(records.bestE1rm.e1rmKg).toFixed(1))}
                {u} <span className="muted">{fmtNum(+conv(records.bestE1rm.weightKg).toFixed(1))}×{records.bestE1rm.reps} · {fmtDate(records.bestE1rm.date)}</span>
              </dd>
            </>
          )}
          {records?.heaviest && (
            <>
              <dt>Heaviest</dt>
              <dd>
                {fmtNum(+conv(records.heaviest.weightKg).toFixed(1))}
                {u} × {records.heaviest.reps} <span className="muted">{fmtDate(records.heaviest.date)}</span>
              </dd>
            </>
          )}
        </dl>
        {records && records.repsAtWeight.length > 0 && (
          <>
            <h3>Most reps at a weight</h3>
            <ul className="records-list">
              {records.repsAtWeight.slice(0, 6).map((r) => (
                <li key={r.weightKg}>
                  <b>{fmtNum(+conv(r.weightKg).toFixed(1))}{u}</b> × {r.reps} <span className="muted">{fmtDate(r.date)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card">
        <h2>Weekly volume ({u} × reps)</h2>
        <Segmented small label="Volume scope" options={SCOPES} value={scope} onChange={setScope} />
        {volume.length ? (
          <BarChart
            ariaLabel="Weekly training volume"
            labels={volume.map((v) => fmtDate(v.weekStart))}
            values={volume.map((v) => conv(v.volumeKg))}
          />
        ) : (
          <p className="muted">No volume yet.</p>
        )}
        <p className="muted chart-note">Last {volume.length} weeks, weeks start on Monday.</p>
      </section>

      {picking && (
        <ExercisePicker
          title="Exercise"
          catalog={catalog}
          onPick={(name) => {
            setExercise(name);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
